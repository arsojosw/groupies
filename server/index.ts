import { registerSheetHandlers, tokenHpToSheet, notifySheet } from "./sheetHandlers";
import { registerCastHandlers } from "./castSpell";
import { registerGroupRollHandlers } from "./groupRoll";
import { registerWeatherHandlers } from "./weatherHandlers";
import { registerScaleHandlers } from "./scaleHandlers";
import { registerFxHandlers, drawingFxOf, FADE_MS } from "./fxHandlers";
import { registerThemeHandlers } from "./themeHandlers";
import { registerNotesHandlers } from "./notesHandlers";
import { duplicateSavedToken } from "./sheetTokens";
import { portraitOf, setPortrait, setEngine, sheetsOf } from "./sheets";
import { ENGINES } from "./rulesets";
import { pullFromSheet, createSheetForToken } from "./sheetTokens";
import express from "express";
import { createServer } from "http";
import { promises as fsp } from "fs";
import path from "path";
import { randomBytes, randomUUID } from "crypto";
import { Server } from "socket.io";
import type { Socket } from "socket.io";
import {
  db, loadDb, save, newSession, accountFromSession, endSession,
  createGm, checkLogin, createPlayer, ensureAdmin,
  setPassword, purgeOrphanSessions, logEvent, tierSetting, TIERS, DEFAULT_MEASURE,
  sessionRoom, roomsOf, createRoom, hashSecret, checkSecret,
} from "./store";
import type { Account, Campaign, Drawing, Measure, Msg, Role, SceneMap, Tier, Token } from "./store";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

const CELL = 40;
const MAX_TOKENS = 50; // tokens on one map
const MAX_LIBRARY = 200; // saved tokens
const MAX_DRAWINGS = 100; // polygons on one map
const MAX_POINTS = 60; // corners in one polygon
const MIN_MAP = 400;
const MAX_MAP = 4000;
const MAX_MAP_BYTES = 6 * 1024 * 1024;
const MAX_TOKEN_BYTES = 2 * 1024 * 1024;
const MAX_THUMB_BYTES = 300 * 1024; // map previews are small
const UPLOAD_DIR = path.join(process.cwd(), "uploads");
const COLORS = ["#378ADD", "#D85A30", "#2ecc71", "#f1c40f", "#9b59b6", "#1abc9c", "#e84393", "#e67e22"];

// Token actions (the buttons that appear when a token is selected)
const ACTION_LABELS: Record<string, string> = { sword: "Melee Attack", bow: "Ranged Attack" };
const AMMO = ["arrow", "gun"]; // ammo types the Ranged Attack accepts
const RANGED_HIT_CENTER = false; // false: the shot ends where it touches the target's edge; true: at its center
const MELEE_STOP_AT_CONTACT = true; // the attacker stops where its edge touches the edge of the target

type Cb = (res: Record<string, unknown>) => void;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const gmRoom = (c: Campaign) => `gm:${c.id}`;
const playerRoom = (c: Campaign) => `pl:${c.id}`;
const acctRoom = (id: string) => `acct:${id}`;
const everyone = (c: Campaign) => [gmRoom(c), playerRoom(c)];

// ---------- two maps: the one the GM has open (activeMapId) and the one the players are on (playerMapId) ----------
// The GM's socket works on the campaign itself (camp.map = the GM's map). A player's socket works on a view of it
// in which camp.map / camp.tokens are the players' map. Everything about a map is sent only to whoever is on it.
const playerMapIdOf = (c: Campaign): string => {
  const id = (c as { playerMapId?: string }).playerMapId;
  return id && c.maps[id] ? id : c.activeMapId;
};
const views = new WeakMap<Campaign, Campaign>();
function playerView(c: Campaign): Campaign {
  let v = views.get(c);
  if (!v) {
    v = new Proxy(c, {
      get(target, prop) {
        if (prop === "map") return target.maps[playerMapIdOf(target)];
        if (prop === "tokens") return target.maps[playerMapIdOf(target)].tokens;
        if (prop === "__base") return target;
        return Reflect.get(target, prop, target);
      },
      set(target, prop, value) {
        return Reflect.set(target, prop, value, target);
      },
    });
    views.set(c, v);
  }
  return v;
}
const baseOf = (c: Campaign): Campaign => (c as unknown as { __base?: Campaign }).__base ?? c;
// The rooms that see the map with this id ("nobody" when no one is on it)
function roomsOfMap(c: Campaign, mapId: string, who: "all" | "gm" | "players" = "all"): string[] {
  const b = baseOf(c);
  const r: string[] = [];
  if (who !== "players" && mapId === b.activeMapId) r.push(gmRoom(b));
  if (who !== "gm" && mapId === playerMapIdOf(b)) r.push(playerRoom(b));
  return r.length ? r : ["nobody"];
}
// The rooms that see camp.map (the map this socket works on)
const mapRooms = (c: Campaign, who: "all" | "gm" | "players" = "all") => roomsOfMap(c, c.map.id, who);
// A token changed somewhere: tell whoever is on its map
function emitTokenAnywhere(c: Campaign, event: string, t: Token) {
  const b = baseOf(c);
  const m = Object.values(b.maps).find((x) => x.tokens[t.id] === t);
  if (!m) return;
  io.to(roomsOfMap(b, m.id, "gm")).emit(event, t);
  if (!t.hidden) io.to(roomsOfMap(b, m.id, "players")).emit(event, forPlayers(t));
}
// The picture / size of a map changed: whoever is on it gets the new map info
function mapInfoTo(c: Campaign, m: SceneMap) {
  const r = roomsOfMap(c, m.id).filter((x) => x !== "nobody");
  if (r.length) io.to(r).emit("map", mapInfo({ map: m } as unknown as Campaign));
}
const assetUrl = (c: Campaign, file: string) => `/uploads/${c.id}/${file}`;
const cleanName = (v: unknown, fallback: string) => String(v ?? "").trim().slice(0, 40) || fallback;

// Writes to the activity log and shows the entry live in the admin page
function record(actor: string, action: string, target?: string, detail?: string) {
  io.to("admin").emit("adminLog", logEvent(actor, action, target, detail));
}

// A GM whose paid period has ended becomes "not paid"
function checkExpiry(gm: Account): boolean {
  if (gm.role !== "gm" || gm.paid !== true || gm.paidUntil === undefined || gm.paidUntil > Date.now()) return false;
  gm.paid = false;
  save();
  record("system", "gm.expired", gm.username, `Paid period ended ${new Date(gm.paidUntil).toLocaleDateString()}`);
  io.to("admin").emit("adminGm", gmRow(gm));
  return true;
}

// A table is usable only while its GM is paid and the paid period has not ended
const isActive = (camp: Campaign) => {
  const gm = db.accounts[camp.gmId];
  if (!gm) return false;
  checkExpiry(gm);
  return gm.paid === true;
};

// Simple per-connection rate limit
function allow(socket: Socket, key: string, max: number, windowMs: number) {
  const rl: Record<string, number[]> = (socket.data.rl ??= {});
  const now = Date.now();
  const hits = (rl[key] ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    rl[key] = hits;
    return false;
  }
  hits.push(now);
  rl[key] = hits;
  return true;
}

// Failed sign-ins per username, so one account cannot be guessed at forever
const failedLogins = new Map<string, number[]>();
const FAIL_LIMIT = 8;
const FAIL_WINDOW = 15 * 60_000;
function recentFails(user: string) {
  const now = Date.now();
  const hits = (failedLogins.get(user) ?? []).filter((t) => now - t < FAIL_WINDOW);
  failedLogins.set(user, hits);
  return hits.length;
}
function noteFail(user: string) {
  if (failedLogins.size > 5000) failedLogins.clear();
  const hits = failedLogins.get(user) ?? [];
  hits.push(Date.now());
  failedLogins.set(user, hits);
}

// Validates everything coming from a browser before it is stored
function clean(raw: Partial<Token>, id: string, camp: Campaign): Token {
  const size = clamp(Math.round(Number(raw.size) || 1), 1, 10);
  const color = typeof raw.color === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : "#888888";
  const label = String(raw.label ?? "").trim().slice(0, 20) || "Token";
  const ownerId = typeof raw.ownerId === "string" && camp.memberIds.includes(raw.ownerId) ? raw.ownerId : null;
  const maxHp = clamp(Math.round(Number(raw.maxHp) || 10), 1, 9999);
  const hp = clamp(Math.round(raw.hp === undefined ? maxHp : Number(raw.hp) || 0), 0, maxHp);
  const x = clamp(Number(raw.x) || 0, 0, camp.map.w - size * CELL);
  const y = clamp(Number(raw.y) || 0, 0, camp.map.h - size * CELL);
  // A token image must be one of this table's own uploaded files
  const image =
    typeof raw.image === "string" && Object.values(camp.assets).some((a) => assetUrl(camp, a.file) === raw.image)
      ? raw.image
      : undefined;
  const rot = (((Math.round(Number(raw.rot)) || 0) % 360) + 360) % 360;
  const flip = raw.flip === true;
  const hidden = raw.hidden === true;
  const locked = raw.locked === true ? true : undefined; // locked: nobody can move it
  const z = Math.round(Number(raw.z) || 0);
  // A token can follow a character sheet (only a sheet of this table is accepted)
  const sheetId = typeof raw.sheetId === "string" && camp.sheets?.[raw.sheetId] ? raw.sheetId : undefined;
  const tok: Token = { id, x, y, color, label, size, ownerId, hp, maxHp, image, rot, flip, hidden, z, sheetId, locked };
  if (sheetId && raw.hp === undefined) pullFromSheet(camp, tok); // a new token starts with its sheet's HP and owner
  return tok;
}

// Players do not see the HP of GM tokens (monsters)
function forPlayers(t: Token) {
  if (t.ownerId !== null) return t;
  const { hp, maxHp, ...rest } = t;
  return rest;
}

// Players never receive hidden tokens at all
function tokensFor(camp: Campaign, role: Role) {
  if (role === "gm") return camp.tokens;
  return Object.fromEntries(
    Object.entries(camp.tokens)
      .filter(([, t]) => !t.hidden)
      .map(([id, t]) => [id, forPlayers(t)])
  );
}

function emitToken(camp: Campaign, event: string, t: Token) {
  io.to(mapRooms(camp, "gm")).emit(event, t);
  if (!t.hidden) io.to(mapRooms(camp, "players")).emit(event, forPlayers(t));
}

// Layer number for a new token: above all others
const nextZ = (camp: Campaign) => Object.values(camp.tokens).reduce((m, t) => Math.max(m, t.z ?? 0), -1) + 1;
function addTokenTo(camp: Campaign, raw: Partial<Token>): Token | null {
       const count = Object.keys(camp.tokens).length;
       if (count >= MAX_TOKENS) return null;
       const id = randomUUID();
       const pos = 20 + (count % 10) * 30;
       camp.tokens[id] = clean({ ...raw, x: pos, y: pos, z: nextZ(camp) }, id, camp);
       emitToken(camp, "tokenAdded", camp.tokens[id]);
       return camp.tokens[id];
}

// A colour per player (token ring and 3D dice). The GM picks it; until then a colour from this list. The GM: white dice.
const PLAYER_COLORS = ["#e74c3c", "#3498db", "#2ecc71", "#f39c12", "#9b59b6", "#1abc9c", "#e84393", "#795548"];
function colorOf(camp: Campaign, id: string): string {
  const set = (camp as { playerColors?: Record<string, string> }).playerColors?.[id];
  if (set) return set;
  if (id === camp.gmId) return "#ffffff";
  const i = Math.max(0, camp.memberIds.indexOf(id));
  return PLAYER_COLORS[i % PLAYER_COLORS.length];
}

function membersOf(camp: Campaign) {
  return [camp.gmId, ...camp.memberIds]
    .map((id) => db.accounts[id])
    .filter(Boolean)
    .map((a) => ({ id: a.id, name: a.name, role: a.role, color: colorOf(camp, a.id) }));
}

const canSee = (m: Msg, id: string) => m.to === null || m.fromId === id || m.to.includes(id);

// Dice: NdS, optional kh/kl (keep highest/lowest), optional +/- modifier
function roll(formula: string) {
  const f = formula.replace(/\s/g, "").toLowerCase();
  const m = f.match(/^(\d*)d(\d+)(?:(kh|kl)(\d*))?([+-]\d+)?$/);
  if (!m) return null;
  const n = Math.min(parseInt(m[1] || "1"), 100);
  const sides = parseInt(m[2]);
  const mode = m[3];
  const keepN = mode ? parseInt(m[4] || "1") : n;
  const mod = parseInt(m[5] || "0");
  if (n < 1 || sides < 2 || sides > 1000 || keepN < 1 || keepN > n) return null;
  const rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * sides));
  const order = rolls
    .map((_, i) => i)
    .sort((a, b) => (mode === "kl" ? rolls[a] - rolls[b] : rolls[b] - rolls[a]));
  const kept = new Set(order.slice(0, keepN));
  const keep = rolls.map((_, i) => kept.has(i));
  const total = rolls.reduce((sum, v, i) => sum + (keep[i] ? v : 0), 0) + mod;
  return { formula: f, rolls, sides, keep, total };
}

// Recipients: null = everyone, array = private, undefined = invalid
function parseTo(raw: unknown, camp: Campaign): string[] | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return undefined;
  const valid = new Set([camp.gmId, ...camp.memberIds]);
  const ids = [...new Set(raw.filter((x): x is string => typeof x === "string" && valid.has(x)))].slice(0, 10);
  return ids.length > 0 ? ids : undefined;
}

function postMsg(camp: Campaign, acc: Account, part: Pick<Msg, "to" | "kind" | "text" | "roll"> & { as?: string }) {
  const { as, ...rest } = part;
  const msg: Msg = { id: randomUUID(), ts: Date.now(), fromId: acc.id, fromName: as ?? acc.name, ...rest };
  camp.messages.push(msg);
  if (camp.messages.length > 200) camp.messages.splice(0, camp.messages.length - 200);
  save();
  const rooms = msg.to === null ? everyone(camp) : [acctRoom(acc.id), ...msg.to.map((id) => acctRoom(id))];
  io.to(rooms).emit("chat", msg);
}

// ---------- maps and library ----------
// What players need to know about the open map (never include its tokens here)
const mapInfo = (camp: Campaign) => ({
  id: camp.map.id, name: camp.map.name, image: camp.map.image, w: camp.map.w, h: camp.map.h,
});

const mapList = (camp: Campaign) =>
  Object.values(camp.maps)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((m) => ({ id: m.id, name: m.name, w: m.w, h: m.h, image: m.image, thumb: m.thumb }));


// A saved token made from a map token stays in step with it (name, picture, size...)
function syncLibrary(camp: Campaign, t: Token) {
  const s = camp.library.find((x) => x.fromTokenId === t.id);
  if (!s) return;
  s.label = t.label;
  s.color = t.color;
  s.size = t.size;
  s.maxHp = t.maxHp;
  s.image = t.image;
  s.rot = t.rot;
  s.flip = t.flip;
  s.ownerId = t.ownerId;
  s.sheetId = t.sheetId;
  save();
  io.to(gmRoom(camp)).emit("library", camp.library);
}

// Copy a token into the library. Saving the same token again just updates its entry.
function saveToLibrary(camp: Campaign, t: Token): boolean {
  if (camp.library.some((x) => x.fromTokenId === t.id)) {
    syncLibrary(camp, t);
    return true;
  }
  if (camp.library.length >= MAX_LIBRARY) return false;
  camp.library.push({
    id: randomUUID(), label: t.label, color: t.color, size: t.size, maxHp: t.maxHp,
    image: t.image, rot: t.rot, flip: t.flip, ownerId: t.ownerId, savedAt: Date.now(), fromTokenId: t.id,
    sheetId: t.sheetId,
  });
  save();
  io.to(gmRoom(camp)).emit("library", camp.library);
  return true;
}    

// Storage is one limit for all of a GM's rooms
const roomBytes = (c: Campaign) => Object.values(c.assets).reduce((s, a) => s + a.size, 0);
const gmBytes = (gm: Account | undefined) => (gm ? roomsOf(gm).reduce((s, c) => s + roomBytes(c), 0) : 0);
function tierInfo(camp: Campaign) {
  const gm = db.accounts[camp.gmId];
  const t = tierSetting(gm);
  return {
    tier: gm?.tier ?? "free",
    maxMaps: t.maxMaps,
    mapCount: Object.keys(camp.maps).length,
    storageMb: t.storageMb,
    usedBytes: gmBytes(gm), // all rooms
  };
}

// The GM's map list, open map and tier numbers
function sendMaps(camp: Campaign) {
  io.to(gmRoom(camp)).emit("maps", { activeMapId: camp.activeMapId, playerMapId: playerMapIdOf(camp), maps: mapList(camp), tier: tierInfo(camp) });
}

// Everyone gets the open map, its tokens (players without hidden tokens) and its drawings
// who: "gm" = only the GM (they opened another map; the players stay where they are)
function broadcastScene(camp: Campaign, who: "all" | "gm" = "all") {
  const b = baseOf(camp); // the GM's map
  const pv = playerView(b); // the players' map
  io.to(gmRoom(b)).emit("measure", measureOf(b));
  io.to(gmRoom(b)).emit("scene", { map: mapInfo(b), tokens: tokensFor(b, "gm"), drawings: drawingsOf(b) });
  if (who === "gm") {
    io.to(gmRoom(b)).emit("initiative", initiativeFor(b, "gm"));
    return;
  }
  io.to(playerRoom(b)).emit("measure", measureOf(pv));
  io.to(playerRoom(b)).emit("scene", { map: mapInfo(pv), tokens: tokensFor(pv, "player"), drawings: drawingsOf(pv) });
  sendInitiative(b);
  if (pv.map.id !== b.map.id) sendInitiative(pv);
}

const measureOf = (camp: Campaign): Measure => ({ ...DEFAULT_MEASURE, ...camp.measure, ...(camp.map.ftPerSquare ? { ftPerSquare: camp.map.ftPerSquare } : {}) });
// The polygons of the open map
const drawingsOf = (camp: Campaign): Drawing[] => (camp.map.drawings ??= []);

// ---------- initiative ----------
const initDie = (camp: Campaign) => (camp.initiativeDie === 6 || camp.initiativeDie === 10 ? camp.initiativeDie : 20);

// The initiative of the open map (every map keeps its own)
function initOf(camp: Campaign) {
  return (camp.map.initiative ??= { active: false, startedAt: 0, entries: [] });
}

// Players do not get the entries of hidden tokens
// Players do not get the entries of hidden tokens. Order, round, "now" and "next" are worked out here.
function initiativeFor(camp: Campaign, role: Role) {
  const i = initOf(camp);
  const visible = (id: string) => role === "gm" || (!!camp.tokens[id] && !camp.tokens[id].hidden);
  const entries = role === "gm" ? i.entries : i.entries.filter((e) => visible(e.tokenId));
  const full = turnOrder(camp); // everyone who has a value, highest first
  const cur = i.currentId && full.includes(i.currentId) ? i.currentId : null;
  // The next token to act that this role can see (a player skips hidden ones)
  let next: string | null = null;
  const start = cur ? full.indexOf(cur) : -1;
  for (let k = 1; k <= full.length; k++) {
    const id = full[(start + k) % full.length];
    if (id !== cur && visible(id)) {
      next = id;
      break;
    }
  }
  return {
    active: i.active, startedAt: i.startedAt, die: initDie(camp), round: i.round ?? 1,
    current: cur && visible(cur) ? cur : null, next, order: full.filter(visible), entries,
  };
}

// The turn order: highest value first. Tokens without a value take no turns. Ties: name, then id.
function turnOrder(camp: Campaign): string[] {
  return initOf(camp)
    .entries.filter((e) => e.value !== null && camp.tokens[e.tokenId])
    .sort(
      (a, b) =>
        (b.value as number) - (a.value as number) ||
        camp.tokens[a.tokenId].label.localeCompare(camp.tokens[b.tokenId].label) ||
        a.tokenId.localeCompare(b.tokenId)
    )
    .map((e) => e.tokenId);
}

// Take a token out of the initiative. If it was its turn, the turn steps back one,
// so "Next turn" carries on with the token that came after it.
function dropFromInitiative(camp: Campaign, id: string) {
  const init = initOf(camp);
  if (init.currentId === id) {
    const order = turnOrder(camp);
    const i = order.indexOf(id);
    init.currentId = i > 0 ? order[i - 1] : null;
  }
  init.entries = init.entries.filter((e) => e.tokenId !== id);
}

function sendInitiative(camp: Campaign) {
  io.to(mapRooms(camp, "gm")).emit("initiative", initiativeFor(camp, "gm"));
  io.to(mapRooms(camp, "players")).emit("initiative", initiativeFor(camp, "player"));
}

function sendInit(socket: Socket, acc: Account, camp: Campaign) {
  socket.emit("init", {
    me: { id: acc.id, name: acc.name, role: acc.role },
    campaign: { name: camp.name, id: baseOf(camp).id, hasPassword: !!baseOf(camp).password },
    map: mapInfo(camp),
    members: membersOf(camp),
    tokens: tokensFor(camp, acc.role),
    messages: camp.messages.filter((m) => canSee(m, acc.id)).slice(-50),
    initiative: initiativeFor(camp, acc.role),
    measure: measureOf(camp),
    drawings: drawingsOf(camp),
    ...(acc.role === "gm"
      ? { library: camp.library, maps: mapList(camp), activeMapId: camp.activeMapId, playerMapId: playerMapIdOf(camp), tier: tierInfo(camp) }
      : {}),
  });
}

// Delete uploaded files that no map, token or saved token uses any more
function gcAssets(camp: Campaign) {
  const used = new Set<string>();
  for (const m of Object.values(camp.maps)) {
    if (m.image) used.add(m.image);
    if (m.thumb) used.add(m.thumb);
    for (const t of Object.values(m.tokens)) if (t.image) used.add(t.image);
  }
  for (const s of camp.library) if (s.image) used.add(s.image);
  for (const sh of Object.values(camp.sheets ?? {})) { const u = portraitOf(camp, sh); if (u) used.add(u); }
  for (const [key, a] of Object.entries(camp.assets)) {
    if (used.has(assetUrl(camp, a.file))) continue;
    delete camp.assets[key];
    fsp.unlink(path.join(UPLOAD_DIR, camp.id, a.file)).catch(() => {});
  }
  save();
}

// After a map shrinks, pull its tokens back inside it (only the open map's changes are sent to players)
function fitTokens(camp: Campaign, m: SceneMap = camp.map) {
  for (const t of Object.values(m.tokens)) {
    const x = clamp(t.x, 0, m.w - t.size * CELL);
    const y = clamp(t.y, 0, m.h - t.size * CELL);
    if (x !== t.x || y !== t.y) {
      t.x = x;
      t.y = y;
      if (m.id === camp.activeMapId) emitToken(camp, "tokenUpdated", t);
    }
  }
}

// Check the real file type from its first bytes, not the name the browser claims
function sniff(b: Buffer): "png" | "jpg" | "webp" | null {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (b.length > 12 && b.subarray(0, 8).equals(png)) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

// ---------- game rooms ----------
const onlineIn = (c: Campaign) => {
  const rooms = io.sockets.adapter.rooms;
  return (rooms.get(gmRoom(c))?.size ?? 0) + (rooms.get(playerRoom(c))?.size ?? 0);
};
const engineName = (id: string | undefined) => ENGINES.find((e) => e.id === id)?.name ?? "Tokens only";
function roomRow(c: Campaign) {
  const rooms = io.sockets.adapter.rooms;
  return {
    id: c.id, name: c.name, engine: c.engine ?? "default", engineName: engineName(c.engine),
    players: c.memberIds.map((id) => db.accounts[id]).filter(Boolean)
      .map((a) => ({ id: a.id, name: a.name, color: colorOf(c, a.id), online: (rooms.get(acctRoom(a.id))?.size ?? 0) > 0 })),
    maps: Object.keys(c.maps).length, mapName: c.maps[c.activeMapId]?.name ?? "",
    online: onlineIn(c), gmOnline: (rooms.get(gmRoom(c))?.size ?? 0) > 0,
    hasPassword: !!c.password, storage: roomBytes(c),
    createdAt: c.createdAt ?? 0, lastUsedAt: c.lastUsedAt ?? 0,
  };
}
// What the GM's "My rooms" page shows
function roomsPayload(gm: Account) {
  const t = tierSetting(gm);
  return {
    me: { id: gm.id, name: gm.name }, tier: gm.tier ?? "free", storageMb: t.storageMb, maxMaps: t.maxMaps, usedBytes: gmBytes(gm),
    lastRoomId: gm.campaignId, engines: ENGINES.map((e) => ({ id: e.id, name: e.name })),
    rooms: roomsOf(gm).sort((a, b) => (b.lastUsedAt ?? b.createdAt ?? 0) - (a.lastUsedAt ?? a.createdAt ?? 0)).map(roomRow),
  };
}
// Every open "My rooms" page of this GM gets the new list
async function sendRooms(gm: Account) {
  io.to(`lobby:${gm.id}`).emit("gmRooms", roomsPayload(gm));
  io.to("admin").emit("adminGm", gmRow(gm));
}
// Everyone in a room is signed out of it (room deleted)
async function closeRoom(c: Campaign) {
  const sockets = await io.in(everyone(c)).fetchSockets();
  for (const s of sockets) {
    s.emit(s.data.role === "gm" ? "roomClosed" : "unauth");
    s.disconnect(true);
  }
}

// ---------- superadmin ----------
const MONTH_CHOICES = [1, 3, 6, 12];
const fmtDate = (t: number) => new Date(t).toLocaleDateString();

// Add whole months, keeping the day of month where possible (31 Jan + 1 month = 28/29 Feb)
function addMonths(ts: number, months: number) {
  const d = new Date(ts);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d.getTime();
}

function gmRow(a: Account) {
  const list = roomsOf(a);
  return {
    id: a.id,
    username: a.username ?? a.name,
    campaign: list.map((c) => c.name).join(", "),
    players: list.reduce((n, c) => n + c.memberIds.length, 0),
    online: list.reduce((n, c) => n + onlineIn(c), 0),
    paid: a.paid === true,
    paidUntil: a.paidUntil ?? null,
    tier: a.tier ?? "free",
    maps: list.reduce((n, c) => n + Object.keys(c.maps).length, 0),
    createdAt: a.createdAt ?? 0,
    lastLoginAt: a.lastLoginAt ?? 0,
    storage: gmBytes(a),
    rooms: list.length,
    roomList: list.map((c) => {
      const r = roomRow(c);
      return { id: r.id, name: r.name, engineName: r.engineName, players: r.players.length, maps: r.maps, online: r.online,
        hasPassword: r.hasPassword, storage: r.storage, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt };
    }),
  };
}

const allGmRows = () => {
  const gms = Object.values(db.accounts).filter((a) => a.role === "gm");
  gms.forEach((gm) => checkExpiry(gm));
  return gms.map(gmRow);
};

// Everyone connected to this GM's table is told and disconnected
async function lockCampaign(gm: Account) {
  for (const camp of roomsOf(gm)) {
    const sockets = await io.in(everyone(camp)).fetchSockets();
    for (const s of sockets) {
      s.emit("locked", { role: s.data.role ?? "player", campaign: camp.name });
      s.disconnect(true);
    }
  }
  const lobby = await io.in(`lobby:${gm.id}`).fetchSockets();
  for (const s of lobby) {
    s.emit("locked", { role: "gm", campaign: "" });
    s.disconnect(true);
  }
}

// Sign the GM out of every open window, in every room and on My rooms (their players stay connected)
async function kickGm(gm: Account) {
  const sockets = await io.in([...roomsOf(gm).map(gmRoom), `lobby:${gm.id}`]).fetchSockets();
  for (const s of sockets) {
    s.emit("unauth");
    s.disconnect(true);
  }
}

// Remove a GM, their table, their players and all uploaded images
async function deleteGm(gm: Account) {
  await kickGm(gm);
  for (const camp of roomsOf(gm)) {
    const sockets = await io.in(everyone(camp)).fetchSockets();
    for (const s of sockets) {
      s.emit("unauth");
      s.disconnect(true);
    }
    for (const id of camp.memberIds) delete db.accounts[id];
    delete db.campaigns[camp.id];
    await fsp.rm(path.join(UPLOAD_DIR, camp.id), { recursive: true, force: true }).catch(() => {});
  }
  delete db.accounts[gm.id];
  purgeOrphanSessions();
}

function sendAdminInit(socket: Socket, acc: Account) {
  socket.emit("adminInit", {
    me: { id: acc.id, name: acc.name },
    gms: allGmRows(),
    log: db.log.slice(-300),
    settings: db.settings,
  });
}

function setupAdmin(socket: Socket, acc: Account) {
  socket.join("admin");
  sendAdminInit(socket, acc);

  socket.on("adminList", () => socket.emit("adminGms", allGmRows()));
  socket.on("adminLogList", () => socket.emit("adminLogs", db.log.slice(-500)));

  const findGm = (id: unknown) => {
    const gm = typeof id === "string" ? db.accounts[id] : undefined;
    return gm && gm.role === "gm" ? gm : undefined;
  };

  // Mark paid for 1, 3, 6 or 12 months (months = null: no end date), or mark unpaid
  socket.on("adminSetPaid", async (p: { id?: string; paid?: boolean; months?: number | null }, cb?: Cb) => {
    const gm = findGm(p?.id);
    if (!gm) return cb?.({ error: "GM account not found" });
    if (p.paid === true) {
      const months = p.months === null || p.months === undefined ? null : Number(p.months);
      if (months !== null && !MONTH_CHOICES.includes(months)) return cb?.({ error: "Choose 1, 3, 6 or 12 months" });
      let detail = "No end date";
      if (months === null) {
        gm.paidUntil = undefined;
      } else {
        // Renewing early adds time on top of the current end date; otherwise it starts now
        const base =
          gm.paid === true && gm.paidUntil !== undefined && gm.paidUntil > Date.now() ? gm.paidUntil : Date.now();
        gm.paidUntil = addMonths(base, months);
        detail = `${months} month${months > 1 ? "s" : ""}, until ${fmtDate(gm.paidUntil)}`;
      }
      gm.paid = true;
      save();
      record(acc.name, "gm.paid", gm.username, detail);
    } else {
      gm.paid = false;
      gm.paidUntil = undefined;
      save();
      record(acc.name, "gm.unpaid", gm.username);
      await lockCampaign(gm);
    }
    io.to("admin").emit("adminGm", gmRow(gm));
    cb?.({ ok: true });
  });

  // GM tier: decides the number of maps and the storage
  socket.on("adminSetTier", (p: { id?: string; tier?: string }, cb?: Cb) => {
    const gm = findGm(p?.id);
    if (!gm) return cb?.({ error: "GM account not found" });
    if (!TIERS.includes(p.tier as Tier)) return cb?.({ error: "Unknown tier" });
    const before = gm.tier ?? "free";
    gm.tier = p.tier as Tier;
    save();
    record(acc.name, "gm.tier", gm.username, `${before} -> ${gm.tier}`);
    io.to("admin").emit("adminGm", gmRow(gm));
    for (const camp of roomsOf(gm)) sendMaps(camp); // the GM sees the new limits at once
    cb?.({ ok: true });
  });

  // Limits of each tier
  socket.on(
    "adminSaveSettings",
    (p: { tiers?: Record<string, { maxMaps?: unknown; storageMb?: unknown }> }, cb?: Cb) => {
      const next = { ...db.settings.tiers };
      for (const t of TIERS) {
        const v = p?.tiers?.[t];
        if (!v) continue;
        const maxMaps = Math.round(Number(v.maxMaps));
        const storageMb = Math.round(Number(v.storageMb));
        if (!(maxMaps >= 1 && maxMaps <= 1000)) return cb?.({ error: `${t}: maps must be between 1 and 1000` });
        if (!(storageMb >= 10 && storageMb <= 100000)) return cb?.({ error: `${t}: storage must be 10 to 100000 MB` });
        next[t] = { maxMaps, storageMb };
      }
      db.settings.tiers = next;
      save();
      record(
        acc.name, "settings.tiers", undefined,
        TIERS.map((t) => `${t}: ${next[t].maxMaps} maps, ${next[t].storageMb} MB`).join(" | ")
      );
      io.to("admin").emit("adminSettings", db.settings);
      for (const c of Object.values(db.campaigns)) sendMaps(c);
      cb?.({ ok: true });
    }
  );

  // New random password, shown to the admin once
  socket.on("adminResetPassword", async (p: { id?: string }, cb?: Cb) => {
    const gm = findGm(p?.id);
    if (!gm) return cb?.({ error: "GM account not found" });
    const temp = randomBytes(9).toString("base64url");
    await setPassword(gm, temp);
    failedLogins.delete(gm.username ?? "");
    await kickGm(gm);
    record(acc.name, "gm.password_reset", gm.username);
    cb?.({ ok: true, password: temp });
  });

  socket.on("adminDeleteGm", async (p: { id?: string; confirm?: string }, cb?: Cb) => {
    const gm = findGm(p?.id);
    if (!gm) return cb?.({ error: "GM account not found" });
    if (String(p.confirm ?? "").trim().toLowerCase() !== gm.username) {
      return cb?.({ error: "The typed username does not match" });
    }
    const rooms = roomsOf(gm);
    const players = rooms.reduce((n, c) => n + c.memberIds.length, 0);
    await deleteGm(gm);
    record(acc.name, "gm.deleted", gm.username, `${rooms.length} room(s) and ${players} player account(s) removed`);
    io.to("admin").emit("adminGmRemoved", gm.id);
    cb?.({ ok: true });
  });
}

// ---------- image files ----------
app.use(
  "/uploads",
  express.static(UPLOAD_DIR, {
    index: false,
    maxAge: "7d",
    immutable: true,
    setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff"),
  })
);

app.post("/api/upload", express.raw({ type: () => true, limit: "6mb" }), async (req, res) => {
  try {
    const token = (req.header("authorization") ?? "").replace(/^Bearer /, "");
    const acc = accountFromSession(token);
    // the room this browser tab is in (a GM may have several rooms open)
    const roomId = sessionRoom(token) ?? acc?.campaignId ?? "";
    const camp = acc && acc.role === "gm" && db.campaigns[roomId]?.gmId === acc.id ? db.campaigns[roomId] : undefined;
    if (!acc || !camp) return void res.status(403).json({ error: "Only the GM can upload images" });
    if (!isActive(camp)) return void res.status(403).json({ error: "Your account is not active" });
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) return void res.status(400).json({ error: "Empty upload" });

    const kind = String(req.query.kind);
   if (kind !== "map" && kind !== "token" && kind !== "thumb" && kind !== "sheet") {
      return void res.status(400).json({ error: "Unknown upload type" });
    }
    const ext = sniff(body);
    if (!ext) return void res.status(415).json({ error: "Use a PNG, JPG or WebP image" });
    const maxBytes = kind === "map" ? MAX_MAP_BYTES : kind === "thumb" ? MAX_THUMB_BYTES : MAX_TOKEN_BYTES;
    if (body.length > maxBytes) return void res.status(413).json({ error: "Image is too large" });

    const tok = kind === "token" ? camp.tokens[String(req.query.tokenId)] : undefined;
    if (kind === "token" && !tok) return void res.status(404).json({ error: "Token not found" });
    const sheetT = kind === "sheet" ? sheetsOf(camp)[String(req.query.sheetId)] : undefined;
     if (kind === "sheet" && !sheetT) return void res.status(404).json({ error: "Sheet not found" });
    // Map pictures and previews can be set for any map (default: the open one)
    const mapId = req.query.mapId === undefined ? camp.activeMapId : String(req.query.mapId);
    const target = kind === "map" || kind === "thumb" ? camp.maps[mapId] : undefined;
    if ((kind === "map" || kind === "thumb") && !target) return void res.status(404).json({ error: "Map not found" });

    // Storage limit of the GM's tier, for all their rooms together (the image being replaced does not count)
    const quotaMb = tierSetting(acc).storageMb;
    const replacedUrl = kind === "map" ? target?.image : kind === "thumb" ? target?.thumb : kind === "sheet" && sheetT ? portraitOf(camp, sheetT) : tok?.image;
    const used = gmBytes(acc) - Object.values(camp.assets).reduce((sum, a) => sum + (replacedUrl === assetUrl(camp, a.file) ? a.size : 0), 0);
    if (used + body.length > quotaMb * 1024 * 1024) {
      return void res.status(413).json({ error: `Storage full (${quotaMb} MB for all your rooms). Remove some images or ask for a higher tier.` });
    }

    const file = `${randomBytes(16).toString("hex")}.${ext}`;
    await fsp.mkdir(path.join(UPLOAD_DIR, camp.id), { recursive: true });
    await fsp.writeFile(path.join(UPLOAD_DIR, camp.id, file), body);
    camp.assets[file] = { file, size: body.length };
    const url = assetUrl(camp, file);

    if (kind === "map" && target) {
      target.image = url;
      target.thumb = undefined; // the GM's browser makes a new preview
      target.w = clamp(Math.round(Number(req.query.w)) || 2000, MIN_MAP, MAX_MAP);
      target.h = clamp(Math.round(Number(req.query.h)) || 2000, MIN_MAP, MAX_MAP);
      fitTokens(camp, target);
      mapInfoTo(camp, target);
    } else if (kind === "thumb" && target) {
      target.thumb = url;
    } else if (kind === "sheet" && sheetT) {
       setPortrait(camp, sheetT, url);
       notifySheet(camp, sheetT.id);
     } else if (tok) {
      tok.image = url;
      syncLibrary(camp, tok);
      emitToken(camp, "tokenUpdated", tok);
    }
    gcAssets(camp);
    sendMaps(camp);
    res.json({ ok: true });
  } catch (e) {
    console.error("upload failed", e);
    res.status(500).json({ error: "Upload failed" });
  }
});

app.use((err: { type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const big = err.type === "entity.too.large";
  res.status(big ? 413 : 400).json({ error: big ? "Image is too large" : "Bad request" });
});

type Patch = {
  id: string; label?: string; color?: string; size?: number; ownerId?: string | null;
  hp?: number; maxHp?: number; hidden?: boolean; locked?: boolean;
};

// A GM account that may be used (paid, period not over)
const gmActive = (gm: Account) => {
  checkExpiry(gm);
  return gm.paid === true;
};

// GM: their own password (the current session stays valid, other devices are signed out)
function registerAccountHandlers(socket: Socket, acc: Account) {
  socket.on("changePassword", async (p: { current?: string; next?: string }, cb?: Cb) => {
    if (typeof cb !== "function") return;
    if (!allow(socket, "pw", 5, 60_000)) return cb({ error: "Too many attempts, wait a minute" });
    const next = String(p?.next ?? "");
    if (next.length < 8 || next.length > 100) return cb({ error: "New password must be 8-100 characters" });
    const ok = await checkLogin(acc.username ?? "", String(p?.current ?? ""));
    if (!ok || ok.id !== acc.id) return cb({ error: "Current password is wrong" });
    await setPassword(acc, next);
    record(acc.name, "gm.password_changed", acc.username);
    // every session ended: a new one for this tab (inside a room: that room's, and a new account session too)
    const room = sessionRoom(socket.handshake.auth?.session);
    cb({ ok: true, session: newSession(acc.id, room), ...(room ? { base: newSession(acc.id) } : {}) });
  });
}

// GM: the game rooms (from "My rooms" and from inside a room)
const ROOM_PW_MIN = 4;
function registerRoomHandlers(socket: Socket, gm: Account) {
  const own = (id: unknown) => (typeof id === "string" && db.campaigns[id]?.gmId === gm.id ? db.campaigns[id] : undefined);
  const busy = () => !allow(socket, "rooms", 20, 10_000);
  socket.on("roomsList", (cb?: Cb) => cb?.({ ok: true, ...roomsPayload(gm) }));
  socket.on("roomCreate", async (p: { name?: string; engine?: string; password?: string }, cb?: Cb) => {
    if (busy()) return cb?.({ error: "Too fast, wait a moment" });
    if (!gmActive(gm)) return cb?.({ error: "Your account is not active" });
    const name = String(p?.name ?? "").trim().slice(0, 40);
    if (!name) return cb?.({ error: "Give the room a name" });
    const engine = ENGINES.some((e) => e.id === p?.engine) ? String(p.engine) : "default";
    const pw = String(p?.password ?? "");
    if (pw && (pw.length < ROOM_PW_MIN || pw.length > 100)) return cb?.({ error: `Room password: ${ROOM_PW_MIN}-100 characters (or none)` });
    const c = createRoom(gm, name, engine);
    if (pw) c.password = await hashSecret(pw);
    save();
    record(gm.name, "room.created", gm.username, `${c.name} (${engineName(engine)})${pw ? "" : ", no password"}`);
    await sendRooms(gm);
    cb?.({ ok: true, id: c.id });
  });
  socket.on("roomEnter", (p: { id?: string }, cb?: Cb) => {
    const c = own(p?.id);
    if (!c) return cb?.({ error: "That room no longer exists" });
    if (!gmActive(gm)) return cb?.({ error: "Your account is not active" });
    cb?.({ ok: true, session: newSession(gm.id, c.id) }); // a session for this room (this browser tab)
  });
  socket.on("roomRename", (p: { id?: string; name?: string }, cb?: Cb) => {
    const c = own(p?.id);
    if (!c) return cb?.({ error: "That room no longer exists" });
    const name = String(p?.name ?? "").trim().slice(0, 40);
    if (!name) return cb?.({ error: "Give the room a name" });
    c.name = name;
    save();
    void sendRooms(gm);
    cb?.({ ok: true });
  });
  // one password for every player of the room; a new one replaces the old one; null removes it
  socket.on("roomSetPassword", async (p: { id?: string; password?: string | null }, cb?: Cb) => {
    if (busy()) return cb?.({ error: "Too fast, wait a moment" });
    const c = own(p?.id);
    if (!c) return cb?.({ error: "That room no longer exists" });
    if (p?.password === null || p?.password === "") {
      delete c.password;
      record(gm.name, "room.password_removed", gm.username, c.name);
    } else {
      const pw = String(p?.password ?? "");
      if (pw.length < ROOM_PW_MIN || pw.length > 100) return cb?.({ error: `Room password: ${ROOM_PW_MIN}-100 characters` });
      c.password = await hashSecret(pw);
      record(gm.name, "room.password_set", gm.username, c.name);
    }
    save();
    io.to(gmRoom(c)).emit("roomInfo", { id: c.id, name: c.name, hasPassword: !!c.password });
    await sendRooms(gm);
    cb?.({ ok: true });
  });
  socket.on("roomDelete", async (p: { id?: string; confirm?: string }, cb?: Cb) => {
    const c = own(p?.id);
    if (!c) return cb?.({ error: "That room no longer exists" });
    if (roomsOf(gm).length <= 1) return cb?.({ error: "You need at least one room" });
    if (String(p?.confirm ?? "").trim() !== c.name) return cb?.({ error: "The typed room name does not match" });
    await closeRoom(c);
    for (const id of c.memberIds) delete db.accounts[id];
    delete db.campaigns[c.id];
    gm.roomIds = (gm.roomIds ?? []).filter((x) => x !== c.id);
    if (gm.campaignId === c.id) gm.campaignId = gm.roomIds[0] ?? "";
    for (const [k, v] of Object.entries(db.sessions)) if (v.roomId === c.id) delete db.sessions[k];
    purgeOrphanSessions();
    await fsp.rm(path.join(UPLOAD_DIR, c.id), { recursive: true, force: true }).catch(() => {});
    save();
    record(gm.name, "room.deleted", gm.username, c.name);
    await sendRooms(gm);
    cb?.({ ok: true });
  });
}

io.on("connection", (socket) => {
  const session = socket.handshake.auth?.session;
  const acc0 = accountFromSession(session);
  // A GM works in one room per browser tab: the room of this session. A GM session without a room: "My rooms".
  const room0 = acc0?.role === "gm" ? sessionRoom(session) : undefined;
  const camp0 =
    !acc0 || acc0.role === "admin" ? undefined
    : acc0.role === "gm" ? (room0 && db.campaigns[room0]?.gmId === acc0.id ? db.campaigns[room0] : undefined)
    : db.campaigns[acc0.campaignId];
  const lobby = acc0?.role === "gm" && !camp0;

  // ---------- available before signing in ----------
  socket.on("register", async (p: { username?: string; password?: string; campaignName?: string }, cb?: Cb) => {
    if (typeof cb !== "function") return;
    if (!allow(socket, "auth", 5, 60_000)) return cb({ error: "Too many attempts, wait a minute" });
    const res = await createGm(String(p?.username ?? ""), String(p?.password ?? ""), String(p?.campaignName ?? ""));
    if ("error" in res) return cb({ error: res.error });
    res.account.lastLoginAt = Date.now();
    record(res.account.name, "gm.registered", res.account.name, `Table: ${db.campaigns[res.account.campaignId]?.name ?? ""}`);
    io.to("admin").emit("adminGm", gmRow(res.account));
    cb({ ok: true, session: newSession(res.account.id) });
  });

  socket.on("login", async (p: { username?: string; password?: string }, cb?: Cb) => {
    if (typeof cb !== "function") return;
    if (!allow(socket, "auth", 5, 60_000)) return cb({ error: "Too many attempts, wait a minute" });
    const uname = String(p?.username ?? "").trim().toLowerCase();
    if (recentFails(uname) >= FAIL_LIMIT) {
      return cb({ error: "Too many failed attempts for this account. Try again in 15 minutes." });
    }
    const found = await checkLogin(uname, String(p?.password ?? ""));
    if (!found) {
      noteFail(uname);
      if (recentFails(uname) === FAIL_LIMIT) {
        record("system", "login.lockout", uname, "Too many failed sign-ins: blocked for 15 minutes");
      }
      return cb({ error: "Wrong username or password" });
    }
    failedLogins.delete(uname);
    found.lastLoginAt = Date.now();
    if (found.role === "admin") record(found.name, "admin.login");
    save();
    cb({ ok: true, session: newSession(found.id) });
  });

  // Old invite links (replaced by room links)
  socket.on("join", (_p: unknown, cb?: Cb) => {
    if (typeof cb === "function") cb({ error: "Invite links are no longer used. Ask your GM for the room link." });
  });

  // A room link: /?room=<id>. The GM goes straight in; players type the room password (if it has one),
  // then pick the name they had or choose a new one.
  socket.on("joinRoom", async (p: { room?: string; password?: string; name?: string; session?: string; playerId?: string }, cb?: Cb) => {
    if (typeof cb !== "function") return;
    if (!allow(socket, "join", 10, 60_000)) return cb({ error: "Too many attempts, wait a minute" });
    const camp = typeof p?.room === "string" ? db.campaigns[p.room] : undefined;
    if (!camp) return cb({ error: "This room link is not valid. Ask your GM for the room link." });

    const existing = accountFromSession(p?.session);
    if (existing && existing.role === "player" && existing.campaignId === camp.id) return cb({ ok: true, session: p.session });
    if (existing && existing.id === camp.gmId) return cb({ ok: true, session: newSession(existing.id, camp.id), gm: true }); // the owner: no password

    if (!isActive(camp)) return cb({ error: "This room is not active right now. Please ask your GM." });
    if (camp.password) {
      const pw = String(p?.password ?? "");
      if (!pw) return cb({ needPassword: true, campaign: camp.name });
      const key = `room:${camp.id}:${socket.handshake.address}`;
      if (recentFails(key) >= FAIL_LIMIT) return cb({ error: "Too many wrong passwords. Try again in 15 minutes." });
      if (!(await checkSecret(pw, camp.password))) {
        noteFail(key);
        return cb({ needPassword: true, campaign: camp.name, error: "Wrong room password" });
      }
    }

    const canCreate = camp.memberIds.length < 20;

    // Come back as a player who already joined this table (no new account, no new link use)
    if (typeof p?.playerId === "string") {
      const player = camp.memberIds.includes(p.playerId) ? db.accounts[p.playerId] : undefined;
      if (!player) return cb({ error: "That name is not at this table any more" });
      postMsg(camp, player, {
        to: [camp.gmId], kind: "action", text: `${player.name} signed in again with an existing name`,
      });
      return cb({ ok: true, session: newSession(player.id) });
    }

    const name = String(p?.name ?? "").trim().slice(0, 20);
    if (!name) {
      // First step: tell the browser who is at this table so one of them can be picked
      const rooms = io.sockets.adapter.rooms;
      return cb({
        needName: true,
        campaign: camp.name,
        canCreate,
        players: camp.memberIds
          .map((id) => db.accounts[id])
          .filter(Boolean)
          .map((a) => ({ id: a.id, name: a.name, online: (rooms.get(acctRoom(a.id))?.size ?? 0) > 0 })),
      });
    }
    if (!canCreate) {
      return cb({ error: "This room is full (20 players). Pick your name from the list, or ask your GM." });
    }
    if (camp.memberIds.some((id) => db.accounts[id]?.name.toLowerCase() === name.toLowerCase())) {
      return cb({ error: "That name is already used at this table. If it is you, pick it from the list." });
    }

    // New player: no token is made, the GM creates and assigns it
    const player = createPlayer(camp, name);
    save();
    io.to(everyone(camp)).emit("members", membersOf(camp));
    const gmAcc = db.accounts[camp.gmId];
    if (gmAcc) void sendRooms(gmAcc);
    postMsg(camp, player, { to: [camp.gmId], kind: "action", text: `${player.name} joined the table (no token yet)` });
    cb({ ok: true, session: newSession(player.id) });
  });

  // Sign out: this session, and (a GM in a room) the account session it came from
  socket.on("logout", (a?: unknown, b?: unknown) => {
    const cb = typeof a === "function" ? (a as () => void) : typeof b === "function" ? (b as () => void) : undefined;
    endSession(session);
    const also = a && typeof a === "object" ? (a as { also?: unknown }).also : undefined;
    if (typeof also === "string" && acc0 && accountFromSession(also)?.id === acc0.id) endSession(also);
    cb?.();
  });

  socket.on("hello", () => {
    if (acc0?.role === "admin") sendAdminInit(socket, acc0);
    else if (lobby && acc0) {
      if (gmActive(acc0)) socket.emit("gmRooms", roomsPayload(acc0));
      else socket.emit("locked", { role: "gm", campaign: "" });
    } else if (acc0 && camp0) {
      if (isActive(camp0)) sendInit(socket, acc0, acc0.role === "gm" ? camp0 : playerView(camp0));
      else socket.emit("locked", { role: acc0.role, campaign: camp0.name });
    } else socket.emit("unauth");
  });

  // ---------- who is this? ----------
  if (acc0?.role === "admin") {
    setupAdmin(socket, acc0);
    return;
  }
  // a GM on "My rooms"
  if (lobby && acc0) {
    if (!gmActive(acc0)) {
      socket.emit("locked", { role: "gm", campaign: "" });
      return;
    }
    socket.data.role = "gm";
    socket.join([acctRoom(acc0.id), `lobby:${acc0.id}`]);
    registerAccountHandlers(socket, acc0);
    registerRoomHandlers(socket, acc0);
    socket.emit("gmRooms", roomsPayload(acc0));
    return;
  }
  if (!acc0 || !camp0) {
    socket.emit("unauth");
    return;
  }
  if (!isActive(camp0)) {
    socket.emit("locked", { role: acc0.role, campaign: camp0.name });
    return;
  }

  // ---------- signed in and active ----------
  const acc = acc0;
  const isGm = acc.role === "gm";
  const camp = isGm ? camp0 : playerView(camp0); // a player works on the players' map
  socket.data.role = acc.role;
  socket.join([acctRoom(acc.id), isGm ? gmRoom(camp) : playerRoom(camp)]);
  sendInit(socket, acc, camp);
  // the room was used now; its GM's "My rooms" pages see who is online
  const roomGm = db.accounts[baseOf(camp).gmId];
  if (isGm) {
    baseOf(camp).lastUsedAt = Date.now();
    acc.campaignId = baseOf(camp).id; // the room used last
    save();
    registerAccountHandlers(socket, acc);
    registerRoomHandlers(socket, acc);
  }
  if (roomGm) void sendRooms(roomGm);
  socket.on("disconnect", () => {
    if (roomGm) setTimeout(() => void sendRooms(roomGm), 100);
  });

  // GM: remove a player. Their tokens stay on the maps and go back to the GM.
  socket.on("removePlayer", async (p: { id?: string }) => {
    if (!isGm || typeof p?.id !== "string" || !camp.memberIds.includes(p.id)) return;
    const id = p.id;
    const playerName = db.accounts[id]?.name ?? "?";
    camp.memberIds = camp.memberIds.filter((m) => m !== id);
    // Tokens on every map, and saved tokens, go back to the GM
    for (const m of Object.values(camp.maps)) {
      for (const t of Object.values(m.tokens)) {
        if (t.ownerId !== id) continue;
        t.ownerId = null;
        if (m.id === camp.activeMapId) emitToken(camp, "tokenUpdated", t); // players now see it as a GM token
      }
    }
    for (const s of camp.library) if (s.ownerId === id) s.ownerId = null;
    delete db.accounts[id];
    purgeOrphanSessions();
    save();
    // Sign the player out of every open window
    const sockets = await io.in(acctRoom(id)).fetchSockets();
    for (const s of sockets) {
      s.emit("unauth");
      s.disconnect(true);
    }
    io.to(everyone(camp)).emit("members", membersOf(camp));
    io.to(gmRoom(camp)).emit("library", camp.library);
    record(acc.name, "player.removed", acc.name, `Removed player ${playerName}`);
  });

    // GM: size of a map (the open one if no id is given)
  socket.on("setMap", (p: { id?: string; w?: number; h?: number }) => {
    const m = p && typeof p.id === "string" ? camp.maps[p.id] : camp.map;
    if (!isGm || !p || !m) return;
    m.w = clamp(Math.round(Number(p.w)) || m.w, MIN_MAP, MAX_MAP);
    m.h = clamp(Math.round(Number(p.h)) || m.h, MIN_MAP, MAX_MAP);
    fitTokens(camp, m);
    save();
    mapInfoTo(camp, m);
    sendMaps(camp);
  });

  // GM: remove the picture of a map (the open one if no id is given)
  socket.on("clearMap", (id?: string) => {
    const m = typeof id === "string" ? camp.maps[id] : camp.map;
    if (!isGm || !m) return;
    m.image = undefined;
    m.thumb = undefined;
    gcAssets(camp);
    mapInfoTo(camp, m);
    sendMaps(camp);
  });

  // GM: the library of maps
  socket.on("createMap", (p: { name?: string }, cb?: Cb) => {
    if (!isGm) return;
    const limit = tierSetting(acc).maxMaps;
    const count = Object.keys(camp.maps).length;
    if (count >= limit) {
      return cb?.({ error: `Your tier allows ${limit} maps. Delete a map or ask the administrator for a higher tier.` });
    }
    const id = randomUUID();
    camp.maps[id] = { id, name: cleanName(p?.name, `Map ${count + 1}`), w: 2000, h: 2000, tokens: {}, createdAt: Date.now() };
    save();
    sendMaps(camp);
    cb?.({ ok: true });
  });

  socket.on("renameMap", (p: { id?: string; name?: string }) => {
    const m = typeof p?.id === "string" ? camp.maps[p.id] : undefined;
    if (!isGm || !m) return;
    m.name = cleanName(p.name, m.name);
    save();
    sendMaps(camp);
    mapInfoTo(camp, m);
  });

  socket.on("deleteMap", (id: string, cb?: Cb) => {
    const m = typeof id === "string" ? camp.maps[id] : undefined;
    if (!isGm || !m) return;
    if (m.id === camp.activeMapId) return cb?.({ error: "Open another map first, then delete this one." });
    if (m.id === playerMapIdOf(camp)) return cb?.({ error: "The players are on this map. Activate another map first." });
    if (Object.keys(camp.maps).length <= 1) return cb?.({ error: "You need at least one map." });
    delete camp.maps[id];
    gcAssets(camp);
    sendMaps(camp);
    cb?.({ ok: true });
  });

  // GM: open this map (the players stay where they are)
  socket.on("activateMap", (id: string) => {
    if (!isGm || typeof id !== "string" || !camp.maps[id] || id === camp.activeMapId) return;
    const pm = camp as { playerMapId?: string };
    if (!pm.playerMapId || !camp.maps[pm.playerMapId]) pm.playerMapId = camp.activeMapId; // players stay on the old map
    camp.activeMapId = id;
    save();
    broadcastScene(camp, "gm");
    sendMaps(camp);
  });

  // GM: move all players to this map (the GM opens it too)
  socket.on("pullPlayers", (id: string) => {
    if (!isGm || typeof id !== "string" || !camp.maps[id]) return;
    camp.activeMapId = id;
    (camp as { playerMapId?: string }).playerMapId = id;
    save();
    broadcastScene(camp);
    sendMaps(camp);
  });

  // GM: the library of saved tokens
  socket.on("saveToken", (p: { id?: string }, cb?: Cb) => {
    const t = typeof p?.id === "string" ? camp.tokens[p.id] : undefined;
    if (!isGm || !t) return cb?.({ error: "Token not found" });
    if (!saveToLibrary(camp, t)) return cb?.({ error: `The library is full (${MAX_LIBRARY} tokens)` });
    cb?.({ ok: true });
  });

  // Place a copy of a saved token on the open map (full HP, visible)
  socket.on("libraryAdd", (p: { id?: string; x?: number; y?: number }) => {
    const s = camp.library.find((x) => x.id === p?.id);
    if (!isGm || !s) return;
    const count = Object.keys(camp.tokens).length;
    if (count >= MAX_TOKENS) return;
    const id = randomUUID();
    const pos = 20 + (count % 10) * 30;
    const hasPos = typeof p.x === "number" && typeof p.y === "number";
    camp.tokens[id] = clean(
      {
        label: s.label, color: s.color, size: s.size, maxHp: s.maxHp, hp: s.sheetId ? undefined : s.maxHp, sheetId: s.sheetId,
        image: s.image, rot: s.rot, flip: s.flip, ownerId: s.ownerId ?? null,
        x: hasPos ? p.x : pos, y: hasPos ? p.y : pos, z: nextZ(camp),
      },
      id, camp
    );
    save();
    emitToken(camp, "tokenAdded", camp.tokens[id]);
  });
// GM: copy a saved token (its character sheet is copied too)
     socket.on("libraryDuplicate", (p: { id?: string }, cb?: Cb) => {
       if (!isGm) return;
       const r = duplicateSavedToken(camp, p?.id, MAX_LIBRARY);
       if ("error" in r) return void cb?.({ error: r.error });
       save();
       if (r.sheet) notifySheet(camp, r.sheet.id);
       io.to(gmRoom(camp)).emit("library", camp.library);
       cb?.({ ok: true });
     });
  socket.on("libraryDelete", (id: string) => {
    if (!isGm) return;
    camp.library = camp.library.filter((s) => s.id !== id);
    gcAssets(camp);
    io.to(gmRoom(camp)).emit("library", camp.library);
    sendMaps(camp);
  });

  // GM: tokens
    socket.on("addToken", (raw: Partial<Token> & { save?: boolean; sheet?: boolean }) => {
    if (!isGm || !raw || typeof raw !== "object") return;
    const count = Object.keys(camp.tokens).length;
    if (count >= MAX_TOKENS) return;
    const id = randomUUID();
    const pos = 20 + (count % 10) * 30;
    const hasPos = typeof raw.x === "number" && typeof raw.y === "number";
    camp.tokens[id] = clean(
      { ...raw, x: hasPos ? raw.x : pos, y: hasPos ? raw.y : pos, z: nextZ(camp) },
      id, camp
    );
    if (raw.sheet === true) { const made = createSheetForToken(camp, camp.tokens[id]); if (made) notifySheet(camp, made.id); }
     if (raw.save === true) saveToLibrary(camp, camp.tokens[id]); // also keep it in the library
    save();
    emitToken(camp, "tokenAdded", camp.tokens[id]);
  });

  socket.on("updateToken", (p: Patch) => {
    if (!isGm || !p) return;
    const cur = camp.tokens[p.id];
    if (!cur) return;
    const wasHidden = !!cur.hidden;
    const next = clean(
      {
        ...cur,
        label: p.label ?? cur.label,
        color: p.color ?? cur.color,
        size: p.size ?? cur.size,
        ownerId: p.ownerId === undefined ? cur.ownerId : p.ownerId,
        hp: p.hp ?? cur.hp,
        maxHp: p.maxHp ?? cur.maxHp,
        hidden: p.hidden ?? cur.hidden,
        locked: p.locked ?? cur.locked,
      },
      cur.id, camp
    );
    camp.tokens[cur.id] = next;
    if (next.sheetId) tokenHpToSheet(camp, next, next.hp, { id: acc.id, isGm: true }); // a linked token's HP goes to its sheet

    syncLibrary(camp, next);
    save();
    if (!wasHidden && next.hidden) {
      // Hiding: players lose the token completely
      io.to(mapRooms(camp, "gm")).emit("tokenUpdated", next);
      io.to(mapRooms(camp, "players")).emit("tokenRemoved", next.id);
    } else if (wasHidden && !next.hidden) {
      // Revealing: players receive it as a new token
      io.to(mapRooms(camp, "gm")).emit("tokenUpdated", next);
      io.to(mapRooms(camp, "players")).emit("tokenAdded", forPlayers(next));
    } else {
      emitToken(camp, "tokenUpdated", next);
    }
    if (wasHidden !== !!next.hidden) sendInitiative(camp); // players gain or lose that token's entry
  });

  socket.on("clearTokenImage", (id: string) => {
    if (!isGm) return;
    const t = camp.tokens[id];
    if (!t) return;
    t.image = undefined;
    syncLibrary(camp, t);
    gcAssets(camp);
    emitToken(camp, "tokenUpdated", t);
  });

  // Rotate / flip the picture: the GM for any token, a player for their own
  socket.on("setLook", (p: { id: string; rot?: number; flip?: boolean; size?: number }) => {
    const t = camp.tokens[p?.id];
    if (!t || (!isGm && (t.ownerId !== acc.id || t.hidden))) return;
    if (p.rot !== undefined) t.rot = (((Math.round(Number(p.rot)) || 0) % 360) + 360) % 360;
   if (p.flip !== undefined) t.flip = p.flip === true;
    if (p.size !== undefined) {
      // the token's player may change its size too; it stays inside the map
      t.size = clamp(Math.round(Number(p.size)) || 1, 1, 10);
      t.x = clamp(t.x, 0, camp.map.w - t.size * CELL);
      t.y = clamp(t.y, 0, camp.map.h - t.size * CELL);
    }
    if (isGm) syncLibrary(camp, t);
    save();
    emitToken(camp, "tokenUpdated", t);
  });

  // GM: change the layer order of tokens
  socket.on("reorder", (p: { id: string; op: "front" | "back" | "up" | "down" }) => {
    if (!isGm || !p) return;
    const list = Object.values(camp.tokens).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    const i = list.findIndex((t) => t.id === p.id);
    if (i < 0) return;
    const [t] = list.splice(i, 1);
    const j =
      p.op === "front" ? list.length
      : p.op === "back" ? 0
      : p.op === "up" ? Math.min(i + 1, list.length)
      : Math.max(i - 1, 0);
    list.splice(j, 0, t);
    list.forEach((tok, idx) => {
      if ((tok.z ?? 0) !== idx) {
        tok.z = idx;
        emitToken(camp, "tokenUpdated", tok);
      }
    });
    save();
  });

   socket.on("removeToken", (id: string) => {
    if (!isGm || typeof id !== "string" || !camp.tokens[id]) return;
    try {
      dropFromInitiative(camp, id); // before the token is gone, so the turn can step back
    } catch (e) {
      console.error("removeToken: initiative step failed", e);
    }
    delete camp.tokens[id];
    io.to(mapRooms(camp)).emit("tokenRemoved", id); // tell everyone first, so the token always leaves the screen
    try {
      gcAssets(camp);
      sendInitiative(camp);
    } catch (e) {
      console.error("removeToken: cleanup failed", e);
      save();
    }
  });

  // Players: only their own token
  socket.on("setHp", ({ id, hp }: { id: string; hp: number }) => {
    const t = camp.tokens[id];
    if (!t || (!isGm && (t.ownerId !== acc.id || t.hidden))) return;
    t.hp = clamp(Math.round(Number(hp) || 0), 0, t.maxHp);
     if (t.sheetId) tokenHpToSheet(camp, t, t.hp, { id: acc.id, isGm });
    save();
    emitToken(camp, "tokenUpdated", t);
  });

  socket.on("move", ({ id, x, y }: { id: string; x: number; y: number }) => {
    const t = camp.tokens[id];
    if (!t || (!isGm && (t.ownerId !== acc.id || t.hidden))) return;
    if (t.locked) return; // unlock it first (token toolbar)
    t.x = clamp(Number(x) || 0, 0, camp.map.w - t.size * CELL);
    t.y = clamp(Number(y) || 0, 0, camp.map.h - t.size * CELL);
    save();
    // Moves of hidden tokens are only sent to the GM
    socket.to(t.hidden ? mapRooms(camp, "gm") : mapRooms(camp)).emit("moved", { id, x: t.x, y: t.y });
  });

  // A token uses an action on another token.
  // Melee Attack: the token glides to the target. Ranged Attack: a temporary ammo token flies to the target.
  socket.on("tokenAction", (p: { from?: string; to?: string; action?: string; ammo?: string }) => {
    if (!allow(socket, "act", 10, 10_000)) return;
    const label = p?.action ? ACTION_LABELS[p.action] : undefined;
    const src = typeof p?.from === "string" ? camp.tokens[p.from] : undefined;
    const dst = typeof p?.to === "string" ? camp.tokens[p.to] : undefined;
    if (!label || !src || !dst || src.id === dst.id) return;
    // The GM may use any token. A player: only their own, and only against tokens they can see.
    if (!isGm && (src.ownerId !== acc.id || src.hidden || dst.hidden)) return;

    // If a hidden token is involved, only the GM sees the move or shot and the chat line
    const secret = !!src.hidden || !!dst.hidden;
    const rooms = secret ? mapRooms(camp, "gm") : mapRooms(camp);

    const sSize = src.size * CELL;
    const dSize = dst.size * CELL;
    const sc = { x: src.x + sSize / 2, y: src.y + sSize / 2 };
    const dc = { x: dst.x + dSize / 2, y: dst.y + dSize / 2 };
    const dist = Math.hypot(dc.x - sc.x, dc.y - sc.y);

    if (p.action === "bow") {
      // Ranged Attack: the shooter stays. A shot flies from its edge to the edge of the target.
      const ammo = typeof p.ammo === "string" && AMMO.includes(p.ammo) ? p.ammo : null;
      if (!ammo) return;
      const d = dist || 1;
      const ux = (dc.x - sc.x) / d;
      const uy = (dc.y - sc.y) / d;
      const out = sSize / 2; // leaves from the edge of the shooter
      const hit = RANGED_HIT_CENTER ? 0 : dSize / 2; // ends where it touches the target
      let sx = sc.x + ux * out;
      let sy = sc.y + uy * out;
      let ex = dc.x - ux * hit;
      let ey = dc.y - uy * hit;
      if (dist - out - hit < 8) {
        // Tokens are touching: a very short shot from center to center
        sx = sc.x;
        sy = sc.y;
        ex = dc.x;
        ey = dc.y;
      }
      const flight = Math.hypot(ex - sx, ey - sy);
      const ms = Math.round(clamp(flight / 1.6, 160, 500)); // fast: about 1600 px per second
      io.to(rooms).emit("projectile", {
        id: randomUUID(), ammo, sx, sy, ex, ey,
        angle: (Math.atan2(dc.y - sc.y, dc.x - sc.x) * 180) / Math.PI, // direction in degrees, 0 = right
        ms,
      });
      io.to(rooms).emit("hit", { id: dst.id, delay: ms }); // the target shakes when the shot lands
    } else {
      // Melee Attack: straight line until the edges touch
      let goal = dc;
      if (MELEE_STOP_AT_CONTACT) {
        const contact = (sSize + dSize) / 2;
        goal = dist <= contact
          ? sc // already touching: stay
          : { x: dc.x - ((dc.x - sc.x) / dist) * contact, y: dc.y - ((dc.y - sc.y) / dist) * contact };
      }
      const x = clamp(goal.x - sSize / 2, 0, camp.map.w - sSize);
      const y = clamp(goal.y - sSize / 2, 0, camp.map.h - sSize);
      const moved = Math.hypot(x - src.x, y - src.y);
      const ms = Math.round(clamp(350 + moved * 1.2, 400, 1500));
      src.x = x;
      src.y = y;
      save();
      if (moved >= 1) io.to(rooms).emit("tween", { id: src.id, x, y, ms });
      io.to(rooms).emit("hit", { id: dst.id, delay: moved >= 1 ? ms : 0 }); // the target shakes when the attacker arrives
    }

    postMsg(camp, acc, {
      to: secret ? [camp.gmId] : null,
      kind: "action",
      text: `${src.label} use ${label} to ${dst.label}`,
    });
  });
  
    // ---------- initiative ----------
  // GM: start. Every token of the open map goes into the list and the players are asked to roll.
  socket.on("initiativeStart", () => {
    if (!isGm) return;
    const init = initOf(camp);
    init.active = true;
    init.startedAt = Date.now();
    init.round = 1;
    init.currentId = null;
    init.entries = Object.values(camp.tokens).map((t) => ({ tokenId: t.id, value: null }));
    save();
    sendInitiative(camp);
  });

   // GM: end. The list, the round and the turn are cleared.
  socket.on("initiativeEnd", () => {
    if (!isGm) return;
    const init = initOf(camp);
    init.active = false;
    init.entries = [];
    init.round = 1;
    init.currentId = null;
    save();
    sendInitiative(camp);
  });
  // GM: type a value by hand (null = no value yet)
  socket.on("initiativeSet", (p: { tokenId?: string; value?: number | null }) => {
    if (!isGm || !p) return;
    const entry = initOf(camp).entries.find((e) => e.tokenId === p.tokenId);
    if (!entry) return;
    if (p.value === null || p.value === undefined) {
      entry.value = null;
    } else {
      const v = Math.round(Number(p.value));
      if (!Number.isFinite(v)) return;
      entry.value = clamp(v, -99, 999);
    }
    save();
    sendInitiative(camp);
  });

  // GM: add or remove a token by hand
  socket.on("initiativeAdd", (p: { tokenId?: string }) => {
    const init = initOf(camp);
    if (!isGm || !init.active || typeof p?.tokenId !== "string" || !camp.tokens[p.tokenId]) return;
    if (init.entries.some((e) => e.tokenId === p.tokenId)) return;
    init.entries.push({ tokenId: p.tokenId, value: null });
    save();
    sendInitiative(camp);
  });

 socket.on("initiativeRemove", (p: { tokenId?: string }) => {
    if (!isGm || typeof p?.tokenId !== "string") return;
    dropFromInitiative(camp, p.tokenId);
    save();
    sendInitiative(camp);
  });

  // Roll initiative for a token. The GM can roll for any token (again too); a player once, for their own.
  // GM: roll initiative for every GM token (NPC / monster) that has no value yet. One chat line, for the GM only.
  socket.on("initiativeRollGm", () => {
    if (!isGm || !allow(socket, "init", 20, 10_000)) return;
    const init = initOf(camp);
    if (!init.active) return;
    const sides = initDie(camp);
    const rolled: string[] = [];
    for (const e of init.entries) {
      const t = camp.tokens[e.tokenId];
      if (!t || t.ownerId !== null || e.value !== null) continue;
      e.value = 1 + Math.floor(Math.random() * sides);
      rolled.push(`${t.label} ${e.value}`);
    }
    if (!rolled.length) return;
    save();
    postMsg(camp, acc, { to: [camp.gmId], kind: "action", text: `Initiative (d${sides}) for GM tokens: ${rolled.join(", ")}` });
    sendInitiative(camp);
  });

  socket.on("initiativeRoll", (p: { tokenId?: string }) => {
    if (!allow(socket, "init", 20, 10_000)) return;
    const init = initOf(camp);
    const t = typeof p?.tokenId === "string" ? camp.tokens[p.tokenId] : undefined;
    const entry = t ? init.entries.find((e) => e.tokenId === t.id) : undefined;
    if (!init.active || !t || !entry) return;
    if (!isGm && (t.ownerId !== acc.id || t.hidden || entry.value !== null)) return;
    const sides = initDie(camp);
    const value = 1 + Math.floor(Math.random() * sides);
    entry.value = value;
    save();
    // Shown like any dice roll (3D dice and result popup), under the token's name; secret for a hidden token
    postMsg(camp, acc, {
      to: t.hidden ? [camp.gmId] : null,
      kind: "roll",
      as: t.label,
      roll: { formula: `initiative (d${sides})`, rolls: [value], sides, keep: [true], total: value },
    });
    sendInitiative(camp);
  });

    // GM: next turn. The first press starts the turns; after the last token the round goes up by one.
  socket.on("initiativeNext", () => {
    const init = initOf(camp);
    if (!isGm || !init.active) return;
    const order = turnOrder(camp);
    if (order.length === 0) return;
    const i = init.currentId ? order.indexOf(init.currentId) : -1;
    if (i < 0) {
      init.currentId = order[0]; // turns start (or the current token has no value any more)
    } else if (i + 1 >= order.length) {
      init.currentId = order[0];
      init.round = (init.round ?? 1) + 1;
    } else {
      init.currentId = order[i + 1];
    }
    save();
    sendInitiative(camp);
  });

  // GM: one turn back (also into the previous round)
  socket.on("initiativePrev", () => {
    const init = initOf(camp);
    if (!isGm || !init.active || !init.currentId) return;
    const order = turnOrder(camp);
    const i = order.indexOf(init.currentId);
    if (i < 0) return;
    if (i > 0) {
      init.currentId = order[i - 1];
    } else if ((init.round ?? 1) > 1) {
      init.round = (init.round ?? 1) - 1;
      init.currentId = order[order.length - 1];
    } else {
      return; // already the very first turn
    }
    save();
    sendInitiative(camp);
  });

  // GM: make it a token's turn
  socket.on("initiativeTurn", (p: { tokenId?: string }) => {
    const init = initOf(camp);
    if (!isGm || !init.active || typeof p?.tokenId !== "string" || !turnOrder(camp).includes(p.tokenId)) return;
    init.currentId = p.tokenId;
    save();
    sendInitiative(camp);
  });
  // GM: draw a polygon on the open map
  socket.on("drawingAdd", (p: { points?: unknown; stroke?: unknown; fill?: unknown; opacity?: unknown; fx?: unknown; fxMode?: unknown }) => {
    if (!isGm || !p || !Array.isArray(p.points)) return;
    const list = drawingsOf(camp);
    if (list.length >= MAX_DRAWINGS) return;
    const pts: [number, number][] = [];
    for (const raw of p.points.slice(0, MAX_POINTS)) {
      if (!Array.isArray(raw)) return;
      const x = Number(raw[0]);
      const y = Number(raw[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            pts.push([Math.round(clamp(x, -camp.map.w, camp.map.w * 2) * 10) / 10, Math.round(clamp(y, -camp.map.h, camp.map.h * 2) * 10) / 10]);
    }
    if (pts.length < 3) return;
    const color = (v: unknown) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : null);
    const stroke = color(p.stroke);
    const fill = color(p.fill);
    if (stroke === null && fill === null) return; // the border and the fill cannot both be transparent
    const op = Math.round(Number(p.opacity));
    const opacity = Number.isFinite(op) ? clamp(op, 0, 100) : 100; // fill opacity in %
    const d: Drawing = { id: randomUUID(), points: pts, stroke, fill, ...(fill && opacity < 100 ? { opacity } : {}), ...drawingFxOf(p) };
    list.push(d);
    save();
    io.to(mapRooms(camp)).emit("drawingAdded", d);
    if (d.fxMode === "fade") {
      // "burst, then remove": the shape goes away once its effect has played
      const mapId = camp.map.id;
      setTimeout(() => {
        const l = (camp.maps[mapId] as { drawings?: Drawing[] } | undefined)?.drawings;
        const i = l ? l.findIndex((x: Drawing) => x.id === d.id) : -1;
        if (!l || i < 0) return;
        l.splice(i, 1);
        save();
        io.to(roomsOfMap(camp, mapId)).emit("drawingRemoved", d.id);
      }, FADE_MS);
    }
  });

    // GM: move a polygon (the same shape in a new place)
  socket.on("drawingMove", (p: { id?: string; points?: unknown }) => {
    if (!isGm || typeof p?.id !== "string" || !Array.isArray(p.points)) return;
    const d = drawingsOf(camp).find((x: Drawing) => x.id === p.id);
    if (!d || p.points.length !== d.points.length) return;
    const pts: [number, number][] = [];
    for (const raw of p.points) {
      if (!Array.isArray(raw)) return;
      const x = Number(raw[0]);
      const y = Number(raw[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      pts.push([Math.round(clamp(x, 0, camp.map.w) * 10) / 10, Math.round(clamp(y, 0, camp.map.h) * 10) / 10]);
    }
    d.points = pts;
    save();
    socket.to(mapRooms(camp)).emit("drawingMoved", { id: d.id, points: pts });
  });

  // GM: delete a polygon
  socket.on("drawingDelete", (p: { id?: string }) => {
    if (!isGm || typeof p?.id !== "string") return;
    const list = drawingsOf(camp);
    const i = list.findIndex((d: Drawing) => d.id === p.id);
    if (i < 0) return;
    list.splice(i, 1);
    save();
    io.to(mapRooms(camp)).emit("drawingRemoved", p.id);
  });
  // GM: the dice used for initiative
  socket.on("setInitiativeDie", (die: number) => {
    if (!isGm || ![6, 10, 20].includes(die)) return;
    camp.initiativeDie = die;
    save();
    sendInitiative(camp);
  });

    // GM: feet per square and the four range bands used by the rulers
  socket.on("setMeasure", (p: Partial<Record<keyof Measure, unknown>>, cb?: Cb) => {
    if (!isGm || !p) return;
    const n = (v: unknown) => Math.round(Number(v));
    const m: Measure = {
      ftPerSquare: n(p.ftPerSquare), melee: n(p.melee), veryClose: n(p.veryClose), close: n(p.close), far: n(p.far),
    };
    if (!(m.ftPerSquare >= 1 && m.ftPerSquare <= 100)) return cb?.({ error: "Feet per square must be 1 to 100" });
    if (!(m.melee >= 1 && m.melee < m.veryClose && m.veryClose < m.close && m.close < m.far && m.far <= 10000)) {
      return cb?.({ error: "Ranges must grow: Melee, then Very close, then Close, then Far (in feet)" });
    }
    camp.measure = m;
    save();
    io.to(gmRoom(camp)).emit("measure", measureOf(baseOf(camp)));
    io.to(playerRoom(camp)).emit("measure", measureOf(playerView(baseOf(camp))));
    cb?.({ ok: true });
  });
    // Cursor ping: the browser sends it after a 3 second hold. Everyone sees a ripple with the name.
  // A player drags their token: the GM sees its distance line too (start point, then "done" on the drop)
  socket.on("moveRuler", (p: { tokenId?: string; ax?: number; ay?: number; done?: boolean }) => {
    if (isGm || !allow(socket, "moveRuler", 30, 10_000)) return;
    const t = typeof p?.tokenId === "string" ? camp.tokens[p.tokenId] : undefined;
    if (!t || t.ownerId !== acc.id) return;
    if (p.done === true) {
      io.to(mapRooms(camp, "gm")).emit("moveRuler", { tokenId: t.id, done: true });
      return;
    }
    const ax = Number(p.ax);
    const ay = Number(p.ay);
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) return;
    io.to(mapRooms(camp, "gm")).emit("moveRuler", { tokenId: t.id, ax: clamp(ax, 0, camp.map.w), ay: clamp(ay, 0, camp.map.h) });
  });
  socket.on("ping", (p: { x?: number; y?: number }) => {
    if (!allow(socket, "ping", 3, 10_000)) return;
    const x = Number(p?.x);
    const y = Number(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    io.to(mapRooms(camp)).emit("pinged", {
      id: randomUUID(),
      x: clamp(x, 0, camp.map.w),
      y: clamp(y, 0, camp.map.h),
      name: acc.name,
      gm: isGm,
    });
  });
  registerWeatherHandlers(socket, { camp, isGm, save, paid: () => (db.accounts[baseOf(camp).gmId]?.tier ?? "free") !== "free", broadcast: (ev, payload) => io.to(mapRooms(camp)).emit(ev, payload) });
  registerNotesHandlers(socket, { camp, isGm, save, broadcast: (ev, payload) => io.to(mapRooms(camp)).emit(ev, payload) });
  registerScaleHandlers(socket, { camp, isGm, save, broadcast: (ev, payload) => io.to(everyone(camp)).emit(ev, payload), changed: () => { io.to(gmRoom(camp)).emit("measure", measureOf(baseOf(camp))); io.to(playerRoom(camp)).emit("measure", measureOf(playerView(baseOf(camp)))); } });

  registerThemeHandlers(socket, { camp, isGm, save, broadcast: (ev, payload) => io.to(everyone(camp)).emit(ev, payload) });
  registerFxHandlers(socket, {
    camp, isGm, accId: acc.id, save, accName: acc.name, paid: () => (db.accounts[baseOf(camp).gmId]?.tier ?? "free") !== "free",
    postAction: (text: string) => postMsg(camp, acc, { to: null, kind: "action", text }), // batch 62: Away / back in the chat
    toMap: (ev, payload, gmOnly) => io.to(mapRooms(camp, gmOnly ? "gm" : "all")).emit(ev, payload),
    toCamp: (ev, payload, gmOnly) => io.to(gmOnly ? gmRoom(baseOf(camp)) : everyone(baseOf(camp))).emit(ev, payload),
  });
  registerGroupRollHandlers(socket, {
    camp: baseOf(camp), acc, isGm,
    toAll: (ev, payload) => io.to(everyone(baseOf(camp))).emit(ev, payload),
    postRoll: (roll) => postMsg(camp, acc, { to: null, kind: "roll", roll }),
    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),
    initiative: { // group initiative: the list of the open map (started like the Start initiative button)
      die: () => initDie(baseOf(camp)),
      ensure: () => {
        const b = baseOf(camp);
        const init = initOf(b);
        if (init.active) return false;
        init.active = true;
        init.startedAt = Date.now();
        init.round = 1;
        init.currentId = null;
        init.entries = Object.values(b.tokens).map((t) => ({ tokenId: t.id, value: null }));
        save();
        sendInitiative(b);
        return true;
      },
      set: (tokenId, value) => {
        const b = baseOf(camp);
        const init = initOf(b);
        if (!init.active || !b.tokens[tokenId]) return;
        let e = init.entries.find((x) => x.tokenId === tokenId);
        if (!e) init.entries.push((e = { tokenId, value: null }));
        e.value = clamp(Math.round(value), -99, 999);
        save();
        sendInitiative(b);
      },
    },
  });
  registerCastHandlers(socket, {
    camp: baseOf(camp), acc, isGm, save, changed: (id) => notifySheet(baseOf(camp), id),
    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),
    whisperGm: (text) => postMsg(camp, acc, { to: [baseOf(camp).gmId], kind: "action", text }),
  });
  registerSheetHandlers(socket, {
    gcAssets: () => gcAssets(camp), addToken: (raw) => addTokenTo(camp, raw),
    camp: baseOf(camp), acc, isGm,
    postRoll: (to, roll) => postMsg(camp, acc, { to, kind: "roll", roll }),
    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),
        tokenUpdated: (t) => { syncLibrary(camp, t); emitTokenAnywhere(camp, "tokenUpdated", t); }, // whoever is on the token's map
  });
  // GM: the colour of a player (or of the GM)
  socket.on("setPlayerColor", (p: { id?: string; color?: string }) => {
    if (!isGm || typeof p?.id !== "string" || typeof p.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(p.color)) return;
    if (p.id !== camp.gmId && !camp.memberIds.includes(p.id)) return;
    const c = camp as { playerColors?: Record<string, string> };
    (c.playerColors ??= {})[p.id] = p.color.toLowerCase();
    save();
    io.to(everyone(camp)).emit("members", membersOf(camp));
  });
  // GM: clear the chat for everyone
  socket.on("clearChat", () => {
    if (!isGm) return;
    camp.messages = [];
    save();
    io.to(everyone(camp)).emit("chatCleared");
    postMsg(camp, acc, { to: null, kind: "action", text: "The GM cleared the chat" });
  });
  // Chat and dice
  socket.on("chat", (p: { text?: string; to?: string[] | null }) => {
    if (!allow(socket, "chat", 20, 10_000)) return;
    const text = String(p?.text ?? "").trim().slice(0, 500);
    const to = parseTo(p?.to, camp);
    if (!text || to === undefined) return;
    postMsg(camp, acc, { to, kind: "text", text });
  });

  socket.on("roll", (p: { formula?: string; to?: string[] | null }) => {
    if (!allow(socket, "roll", 20, 10_000)) return;
    const result = roll(String(p?.formula ?? ""));
    const to = parseTo(p?.to, camp);
    if (!result || to === undefined) return;
    postMsg(camp, acc, { to, kind: "roll", roll: result });
  });
});

loadDb().then(async () => {
  const user = process.env.SUPERADMIN_USER;
  const pass = process.env.SUPERADMIN_PASSWORD;
  if (user && pass) {
    const r = await ensureAdmin(user, pass);
    console.log(r.error ? `Superadmin NOT created: ${r.error}` : `Superadmin ready: ${user}`);
  } else {
    console.log("No SUPERADMIN_USER / SUPERADMIN_PASSWORD set: the admin area is disabled");
  }
  // Every minute: switch off GMs whose paid period has ended, even if they are online
  setInterval(() => {
    for (const gm of Object.values(db.accounts)) {
      if (checkExpiry(gm)) void lockCampaign(gm);
    }
  }, 60_000);
  httpServer.listen(3001, () => {
    console.log("Server on http://localhost:3001");
    console.log("Open http://localhost:5173/ to sign in");
  });
});