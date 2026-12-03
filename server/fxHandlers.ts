// Run through index.ts. Particle effects that are saved with a map:
//   - spell areas: a drawing can carry an effect (fire, frost...) shown once (burst), once then removed (fade), or for good (lasting)
//   - token effects: looping effects on a token (burning, blessed...) and an aura ring of N feet
//   - emitters: an effect placed on a point of the map (torch, fireflies...)
// Events (all for the map the socket is on):
//   fxHello (ack: { tokenFx, emitters })          on connect and when the map changes
//   setTokenFx { tokenId, list, aura }            GM, or the player of that token     -> "tokenFx" { tokenId, fx }
//   drawingFx { id, fx, fxMode }                  GM: change the effect of a drawing  -> "drawingFx" { id, fx, fxMode }
//   fxPlay { id }                                 GM: play a drawing's effect again   -> "fxPlay" { id }
//   emitterAdd { kind, x, y, scale, tint? }       GM (tint: paid tiers only)          -> "emitterAdded" Emitter
//   emitterTint { id, tint | null }               GM, paid tiers only                 -> "emitterUpdated" Emitter
//   emitterDelete { id }                          GM                                  -> "emitterRemoved" id
//   tokenEmote { tokenId, emote }                 GM, or the player of that token     -> "tokenEmote" { tokenId, emote | null }
//       one emoticon per token, it stays (saved with the map) until the same one is clicked again or another replaces it.
//       Safety tools: a PLAYER turning on ‼️ / ⚠️ / ⛔️ also raises an alert (‼️ for everyone, ⚠️ ⛔️ for the GM only)
//   alertsHello (ack: Alert[])                    the open alerts this account may see
//   alertClose { id }                             GM                                  -> "alertRemoved" id (to everyone)
//                                                 a new alert                         -> "alertAdded" Alert
import { randomUUID } from "node:crypto";
import type { Campaign } from "./store";

// D&D damage types (frost = Cold, poison = Poison: the ids stay, so saved shapes keep them) + Darkness, Healing light
export const AREA_FX = ["fire", "frost", "lightning", "acid", "poison", "darkness", "healing", "thunder", "force", "necrotic", "psychic", "radiant"] as const;
export const FX_MODES = ["burst", "fade", "lasting"] as const;
// "concentration" is shown as "Hexed" (the id stays, so saved tokens keep it)
export const TOKEN_FX = ["burning", "poisoned", "frozen", "blessed", "invisible", "paralyzed", "concentration", "torch"] as const;
export const EMOTES = ["alert", "warning", "stop", "happy", "laugh", "love", "cool", "sad", "angry", "scared", "surprised", "thinking", "sleepy",
  "hurt", "evil", "sick", "search", "heart", "anger", "zzz", "music", "warning", "stop", "question", "dizzy",
  "yes", "no", "away", "heartbroken", "poop",
  "web", "fly", "unconscious", "stun", "fire", "wet", "death", "star", "break", "ice", "battle", "diamond", "key",
  "navigate", "shield", "horse", "disable", "pin", "water",
  "silence", "leader", "blind", "deaf",
  "slow", "lucky", "stone", "track", "meat", "talk"] as const; // angry: no longer offered, kept so a token can still turn it off
// A token shows up to 3 emoticons at once (stacked down its right side); a 4th one replaces the oldest
export const MAX_EMOTES = 3;
const emoteList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);
// a colour circle a player made: "color:#rrggbb"
export const COLOR_EMOTE = /^color:#[0-9a-f]{6}$/i;
// ✅ / ❌ are votes: the chat says "[Name] said Yes / No"
export const VOTES: Record<string, string> = { yes: "Yes", no: "No" };
// safety tools for roleplay: what the alert says, and who sees it
export const SAFETY: Record<string, { text: string; toAll: boolean }> = {
  alert: { text: "request attention", toAll: true },
  warning: { text: "request stop the game", toAll: false },
  stop: { text: "request stop the game", toAll: false },
  away: { text: "is away from the table", toAll: false },
};
// a player who turns 📴 Away off (or picks another emoticon) is back: the GM is told
export const BACK = { text: "is back at the table", toAll: false };
export const MAX_ALERTS = 30;
export type Alert = { id: string; kind: string; name: string; text: string; ts: number; toAll: boolean };
export const EMOTE_GAP_MS = 600; // one emoticon per socket this often at most
export const EMITTER_KINDS = ["torch", "smoke", "fireflies", "spray", "lava", "portal", "dust"] as const;
export const MAX_EMITTERS = 60;
export const FADE_MS = 3000; // a "fade" area is removed this long after it was drawn

export type TokenFx = { list: string[]; aura?: { ft: number; color: string } };
export type Emitter = { id: string; kind: string; x: number; y: number; scale: number; tint?: string }; // tint: "#rrggbb"
export const TINT_PAID_ONLY = "Colour tints are for paid tiers (Basic, Pro, Master)";
type MapFx = { tokenFx?: Record<string, TokenFx>; emitters?: Emitter[]; tokenEmotes?: Record<string, string[] | string> }; // string: older saves

const hex = (v: unknown) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// The effect fields of a new drawing (index.ts "drawingAdd" adds them to the drawing)
export function drawingFxOf(p: unknown): { fx?: string; fxMode?: string } {
  const o = (p && typeof p === "object" ? p : {}) as { fx?: unknown; fxMode?: unknown };
  const fx = AREA_FX.find((x) => x === o.fx);
  if (!fx) return {};
  const fxMode = FX_MODES.find((x) => x === o.fxMode) ?? "burst";
  return { fx, fxMode };
}

export function cleanTokenFx(raw: unknown): TokenFx | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as { list?: unknown; aura?: unknown };
  const list = Array.isArray(o.list) ? [...new Set(o.list.filter((x): x is string => TOKEN_FX.includes(x as never)))] : [];
  const a = (o.aura && typeof o.aura === "object" ? o.aura : null) as { ft?: unknown; color?: unknown } | null;
  const ft = a ? Math.round(Number(a.ft)) : 0;
  const aura = a && ft > 0 ? { ft: clamp(ft, 5, 120), color: hex(a.color) ?? "#f1c40f" } : undefined;
  if (!list.length && !aura) return null;
  return aura ? { list, aura } : { list };
}

const fxOf = (camp: Campaign) => camp.map as unknown as MapFx;
// safety alerts belong to the campaign (not a map), so they reach the GM whatever map is open
const alertsOf = (camp: Campaign): Alert[] => ((camp as unknown as { alerts?: Alert[] }).alerts ??= []);
type DrawingFx = Record<string, unknown> & { id: string; fx?: string; fxMode?: string };
const drawingsOf = (camp: Campaign): DrawingFx[] => (camp.map as unknown as { drawings?: DrawingFx[] }).drawings ?? [];

type Ctx = {
  camp: Campaign; isGm: boolean; accId: string; save: () => void;
  accName?: string; // shown in safety alerts
  postAction?: (text: string) => void; // a line in the chat (Away / back)
  paid?: () => boolean; // the campaign's GM is on a paid tier (colour tints)
  // send to the whole campaign, wherever they are; gmOnly: only the GM
  toCamp?: (event: string, payload: unknown, gmOnly?: boolean) => void;
  // send to whoever is on this map; gmOnly: only the GM (hidden tokens)
  toMap: (event: string, payload: unknown, gmOnly?: boolean) => void;
};
type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };
type Ack = (r: unknown) => void;

export function registerFxHandlers(socket: Sock, ctx: Ctx) {
  const { camp, isGm } = ctx;
  let count = 0;
  let since = Date.now();
  const allowed = () => {
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    return ++count <= 60;
  };
  const split = (a: unknown, b: unknown): [Record<string, unknown>, Ack | undefined] =>
    typeof a === "function" ? [{}, a as Ack] : [(a && typeof a === "object" ? a : {}) as Record<string, unknown>, typeof b === "function" ? (b as Ack) : undefined];
  const on = (ev: string, fn: (p: Record<string, unknown>, done: Ack) => void) =>
    socket.on(ev, (a: unknown, b: unknown) => {
      const [p, ack] = split(a, b);
      const done: Ack = (r) => ack?.(r);
      if (!allowed()) return done({ error: "Too fast, wait a moment" });
      try { fn(p, done); } catch (e) { console.error(`fx ${ev}:`, e); done({ error: "Something went wrong" }); }
    });

  on("fxHello", (_p, done) => {
    const m = fxOf(camp);
    const tokenFx: Record<string, TokenFx> = {};
    for (const [id, f] of Object.entries(m.tokenFx ?? {})) {
      const t = camp.tokens[id];
      if (t && (isGm || !t.hidden)) tokenFx[id] = f; // players: not for hidden tokens
    }
    const emotes: Record<string, string[]> = {};
    for (const [id, e] of Object.entries(m.tokenEmotes ?? {})) {
      const t = camp.tokens[id];
      if (t && (isGm || !t.hidden) && emoteList(e).length) emotes[id] = emoteList(e);
    }
    const canTint = !!ctx.paid?.();
    // a GM who left the paid tiers keeps the effects, without their colours
    const emitters = (m.emitters ?? []).map((e) => (canTint || !e.tint ? e : { ...e, tint: undefined }));
    done({ tokenFx, emitters, emotes, canTint: isGm && canTint });
  });

  on("setTokenFx", (p, done) => {
    const t = typeof p.tokenId === "string" ? camp.tokens[p.tokenId] : undefined;
    if (!t) return done({ error: "That token is not on this map" });
    if (!isGm && (t.ownerId !== ctx.accId || t.hidden)) return done({ error: "Only the GM or the token's player can do that" });
    const m = fxOf(camp);
    const all = (m.tokenFx ??= {});
    for (const id of Object.keys(all)) if (!camp.tokens[id]) delete all[id]; // tokens that left the map
    const fx = cleanTokenFx(p);
    if (fx) all[t.id] = fx;
    else delete all[t.id];
    ctx.save();
    ctx.toMap("tokenFx", { tokenId: t.id, fx }, !!t.hidden);
    done({ ok: true });
  });

  on("drawingFx", (p, done) => {
    if (!isGm) return done({ error: "Only the GM can do that" });
    const d = drawingsOf(camp).find((x) => x.id === p.id);
    if (!d) return done({ error: "That drawing no longer exists" });
    const f = drawingFxOf(p);
    if (f.fx) { d.fx = f.fx; d.fxMode = f.fxMode === "fade" ? "burst" : f.fxMode; } // an existing area is never removed by itself
    else { delete d.fx; delete d.fxMode; }
    ctx.save();
    ctx.toMap("drawingFx", { id: d.id, fx: d.fx ?? null, fxMode: d.fxMode ?? null });
    done({ ok: true });
  });

  on("fxPlay", (p, done) => {
    if (!isGm) return done({ error: "Only the GM can do that" });
    const d = drawingsOf(camp).find((x) => x.id === p.id);
    if (!d?.fx) return done({ error: "That drawing has no effect" });
    ctx.toMap("fxPlay", { id: d.id });
    done({ ok: true });
  });

  on("emitterAdd", (p, done) => {
    if (!isGm) return done({ error: "Only the GM can do that" });
    const kind = EMITTER_KINDS.find((k) => k === p.kind);
    const x = Number(p.x), y = Number(p.y);
    if (!kind || !Number.isFinite(x) || !Number.isFinite(y)) return done({ error: "Choose an effect and a spot on the map" });
    const m = fxOf(camp);
    const list = (m.emitters ??= []);
    if (list.length >= MAX_EMITTERS) return done({ error: `A map can have ${MAX_EMITTERS} effects at most` });
    const scale = clamp(Number(p.scale) || 1, 0.5, 3);
    const tint = hex(p.tint);
    if (tint && !ctx.paid?.()) return done({ error: TINT_PAID_ONLY });
    const e: Emitter = {
      id: randomUUID(), kind,
      x: Math.round(clamp(x, 0, camp.map.w)), y: Math.round(clamp(y, 0, camp.map.h)), scale: Math.round(scale * 10) / 10,
      ...(tint ? { tint } : {}),
    };
    list.push(e);
    ctx.save();
    ctx.toMap("emitterAdded", e);
    done({ ok: true, id: e.id });
  });

  let lastEmote = 0;
  on("tokenEmote", (p, done) => {
    const t = typeof p.tokenId === "string" ? camp.tokens[p.tokenId] : undefined;
    const clear = p.emote === "clear"; // take every emoticon off the token
    const emote: string | undefined = clear ? "clear"
      : typeof p.emote === "string" && COLOR_EMOTE.test(p.emote) ? p.emote.toLowerCase() : EMOTES.find((e) => e === p.emote);
    if (!t || !emote) return done({ error: "Pick a token and an emoticon" });
    if (!isGm && (t.ownerId !== ctx.accId || t.hidden)) return done({ error: "Only the GM or the token's player can do that" });
    const now = Date.now();
    if (now - lastEmote < EMOTE_GAP_MS) return done({ error: "Too fast, wait a moment" });
    lastEmote = now;
    const m = fxOf(camp);
    const all = (m.tokenEmotes ??= {});
    for (const id of Object.keys(all)) if (!camp.tokens[id]) delete all[id]; // tokens that left the map
    const before = emoteList(all[t.id]);
    const on = !clear && !before.includes(emote); // one the token shows already: turned off
    let next: string[];
    if (clear) next = [];
    else if (!on) next = before.filter((e) => e !== emote);
    else {
      next = [...before.filter((e) => !(VOTES[emote] && VOTES[e])), emote]; // one vote at a time (✅ or ❌)
      while (next.length > MAX_EMOTES) next.shift(); // a 4th replaces the oldest
    }
    if (next.length) all[t.id] = next;
    else delete all[t.id];
    ctx.save();
    ctx.toMap("tokenEmote", { tokenId: t.id, emotes: next, emote: on ? emote : null }, !!t.hidden);
    const safety = SAFETY[emote];
    const name = String(ctx.accName ?? t.label ?? "A player").slice(0, 40);
    const list = alertsOf(camp);
    const raise = (kind: string, text: string, toAll: boolean) => {
      const a: Alert = { id: randomUUID(), kind, name, text, ts: now, toAll };
      list.push(a);
      if (list.length > MAX_ALERTS) list.splice(0, list.length - MAX_ALERTS);
      ctx.save();
      (ctx.toCamp ?? ctx.toMap)("alertAdded", a, !a.toAll);
    };
    if (on && safety && !isGm) raise(emote, safety.text, safety.toAll);
    if (!isGm && on && emote === "away") ctx.postAction?.(`📴 ${name} is away from the table`);
    if (on && VOTES[emote]) ctx.postAction?.(`${VOTES[emote] === "Yes" ? "✅" : "❌"} ${isGm ? t.label || name : name} said ${VOTES[emote]}`);
    // back from Away: its open alert goes, the GM is told
    if (!isGm && before.includes("away") && !next.includes("away")) {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].kind === "away" && list[i].name === name) {
          (ctx.toCamp ?? ctx.toMap)("alertRemoved", list[i].id);
          list.splice(i, 1);
        }
      }
      raise("back", BACK.text, BACK.toAll);
      ctx.postAction?.(`👋 ${name} is back at the table`);
    }
    done({ ok: true, emote: on ? emote : null, emotes: next });
  });

  on("alertsHello", (_p, done) => {
    done(alertsOf(camp).filter((a) => isGm || a.toAll));
  });

  on("alertClose", (p, done) => {
    if (!isGm) return done({ error: "Only the GM can close it" });
    const list = alertsOf(camp);
    const i = list.findIndex((a) => a.id === p.id);
    if (i >= 0) {
      list.splice(i, 1);
      ctx.save();
      (ctx.toCamp ?? ctx.toMap)("alertRemoved", p.id);
    }
    done({ ok: true });
  });

  on("emitterTint", (p, done) => {
    if (!isGm) return done({ error: "Only the GM can do that" });
    if (!ctx.paid?.()) return done({ error: TINT_PAID_ONLY });
    const e = (fxOf(camp).emitters ?? []).find((x) => x.id === p.id);
    if (!e) return done({ error: "That effect is no longer on the map" });
    const tint = hex(p.tint);
    if (tint) e.tint = tint;
    else delete e.tint;
    ctx.save();
    ctx.toMap("emitterUpdated", e);
    done({ ok: true });
  });

  on("emitterDelete", (p, done) => {
    if (!isGm) return done({ error: "Only the GM can do that" });
    const list = fxOf(camp).emitters ?? [];
    const i = list.findIndex((e) => e.id === p.id);
    if (i >= 0) {
      list.splice(i, 1);
      ctx.save();
      ctx.toMap("emitterRemoved", p.id);
    }
    done({ ok: true });
  });
}
