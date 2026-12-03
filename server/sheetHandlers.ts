// Socket events for character sheets. index.ts calls registerSheetHandlers once per signed-in connection.
//
// Browser -> server (all answer with an acknowledgement { ok } or { error }):
//   sheetsHello (ack gets { engine, engines, attribution, sheets })
//   setEngine { engine }                          GM
//   sheetCreate { ownerId }                       GM
//   sheetChange { id, change }                    GM, or the owner unless locked
//   sheetAssign { id, ownerId }                   GM
//   sheetLock { id, target, locked }              GM
//   sheetDelete { id }                            GM
//   contentAdd { list, values } / contentUpdate { id, values } / contentDelete { id }   GM: Library Contents
//   contentToSheet { id, sheetId }                anyone who can change that sheet
//   sheetToken { id }                             GM: put a token for this sheet on the open map
//   sheetPortraitClear { id }                     GM: remove the sheet's picture (the picture is uploaded over HTTP)
//   linkToken { tokenId, sheetId | null }         GM: a token follows a sheet (HP, owner)
//   sheetRoll { id, roll, adv?, gmOnly? }         anyone who can see the sheet; the dice are rolled here
// Server -> browser: engine, sheets (the full list), sheet (one, new or changed), sheetRemoved (an id),
//   content (the whole Library Contents list)
import { save, type Account, type Campaign, type Roll, type Token } from "./store";
import { addContent, contentToSheet, deleteContent, setContentHidden, updateContent, visibleContent } from "./contents"; // + setContentHidden: batch 83
import { createSheetForToken, linkToken, rollerImage, syncTokens, tokenHpToSheet as hpToSheet } from "./sheetTokens";
import {
  assignSheet, canView, changeMany, changeSheet, createSheet, deleteSheet, duplicateSheet, engineInfo, lockSheet, portraitOf, rollFromSheet,
  setEngine, setPortrait, sheetsOf, useRow, viewOf, visibleSheets, type Actor,
} from "./sheets";

// The part of a socket.io Socket used here (so it can be tested with a fake one)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (...args: any[]) => void;
type SocketLike = {
  id: string;
  on(event: string, cb: Listener): unknown;
  emit(event: string, ...args: unknown[]): unknown;
};
type Ack = (r: unknown) => void;
type Conn = { socket: SocketLike; camp: Campaign; actor: Actor };

const conns = new Set<Conn>();
const hits = new Map<string, Map<string, number[]>>();

// At most `max` calls of `key` per `ms` for one connection
function allow(socketId: string, key: string, max: number, ms: number): boolean {
  const now = Date.now();
  const mine = hits.get(socketId) ?? new Map<string, number[]>();
  hits.set(socketId, mine);
  const recent = (mine.get(key) ?? []).filter((t) => now - t < ms);
  if (recent.length >= max) {
    mine.set(key, recent);
    return false;
  }
  recent.push(now);
  mine.set(key, recent);
  return true;
}

const inCamp = (camp: Campaign) => [...conns].filter((c) => c.camp.id === camp.id);

// Send one sheet to everyone who may see it; tell those who just lost it to drop it
function pushSheet(camp: Campaign, id: string, before: Conn[] = []) {
  const sheet = sheetsOf(camp)[id];
  if (!sheet) return;
  const view = viewOf(camp, sheet);
  if (!view) return;
  const now = inCamp(camp).filter((c) => canView(camp, sheet, c.actor));
  for (const c of now) c.socket.emit("sheet", view);
  for (const c of before) if (!now.includes(c)) c.socket.emit("sheetRemoved", id);
}

const viewersOf = (camp: Campaign, id: string) =>
  inCamp(camp).filter((c) => sheetsOf(camp)[id] && canView(camp, sheetsOf(camp)[id], c.actor));

export function registerSheetHandlers(
  socket: SocketLike,
  who: {
    camp: Campaign; acc: Pick<Account, "id">; isGm: boolean;
    // Puts a roll in the chat (index.ts gives this: it wraps postMsg). to: null = everyone, or a list of account ids.
    postRoll: (to: string[] | null, roll: Roll) => void;
    // Puts a line in the chat for everyone, e.g. "Mira used Potion (2 left)" (index.ts gives this: it wraps postMsg)
    postAction?: (text: string) => void;
    // Tells everyone that a token changed (index.ts gives this: it wraps emitToken)
    tokenUpdated: (t: Token) => void;
    // Deletes uploaded files nothing uses any more (index.ts gives this: it wraps gcAssets)
    gcAssets: () => void;
    // Puts a new token on the open map and tells everyone; null when the map is full (index.ts gives this)
    addToken: (raw: Partial<Token>) => Token | null;
  }
) {
  const { camp } = who;
  const actor: Actor = { id: who.acc.id, isGm: who.isGm };
  const conn: Conn = { socket, camp, actor };
  conns.add(conn);
  socket.on("disconnect", () => {
    conns.delete(conn);
    hits.delete(socket.id);
  });

  // One wrapper for every event: payload shape, acknowledgement, rate limit, and no crash on bad input
  const on = (
    event: string, limit: [number, number],
    fn: (p: Record<string, unknown>, done: (r: unknown) => void) => void
  ) =>
    socket.on(event, (a: unknown, b: unknown) => {
      const ack = typeof a === "function" ? (a as Ack) : typeof b === "function" ? (b as Ack) : undefined;
      const done = (r: unknown) => {
        if (ack) ack(r);
      };
      const p = a && typeof a === "object" && !Array.isArray(a) ? (a as Record<string, unknown>) : {};
      if (!allow(socket.id, event, limit[0], limit[1])) return done({ error: "Slow down a little" });
      try {
        fn(p, done);
      } catch (e) {
        console.error(`${event} failed:`, e);
        done({ error: "Something went wrong" });
      }
    });

  const gmOnly = (done: (r: unknown) => void) => {
    if (actor.isGm) return true;
    done({ error: "Only the GM can do that" });
    return false;
  };
  const sheetFor = (p: Record<string, unknown>, done: (r: unknown) => void) => {
    const s = typeof p.id === "string" ? sheetsOf(camp)[p.id] : undefined;
    if (!s) done({ error: "That sheet no longer exists" });
    return s;
  };

  on("sheetsHello", [10, 10_000], (_p, done) =>
    done({ ...engineInfo(camp), isGm: actor.isGm, sheets: visibleSheets(camp, actor), content: visibleContent(camp, actor.isGm) })
  );

  on("setEngine", [10, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const r = setEngine(camp, p.engine);
    if ("error" in r) return done(r);
    save();
    for (const c of inCamp(camp)) {
      c.socket.emit("engine", engineInfo(camp));
      c.socket.emit("sheets", visibleSheets(camp, c.actor));
      c.socket.emit("content", visibleContent(camp, c.actor.isGm));
    }
    done({ ok: true });
  });

  on("sheetCreate", [20, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const r = createSheet(camp, p.ownerId);
    if ("error" in r) return done(r);
    save();
    pushSheet(camp, r.sheet.id);
    done({ ok: true, id: r.sheet.id });
  });

  on("sheetChange", [60, 5_000], (p, done) => {
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = changeSheet(camp, sheet, p.change, actor);
    if ("error" in r) return done(r);
    for (const tk of syncTokens(camp, sheet.id)) who.tokenUpdated(tk); // tokens follow the sheet's HP
    save();
    pushSheet(camp, sheet.id);
    done({ ok: true });
  });

  on("sheetAssign", [30, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const before = viewersOf(camp, sheet.id);
    const r = assignSheet(camp, sheet, p.ownerId);
    if ("error" in r) return done(r);
    for (const tk of syncTokens(camp, sheet.id)) who.tokenUpdated(tk); // the token's owner follows the sheet
    save();
    pushSheet(camp, sheet.id, before);
    done({ ok: true });
  });

  on("sheetLock", [30, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = lockSheet(sheet, p.target, p.locked);
    if ("error" in r) return done(r);
    save();
    pushSheet(camp, sheet.id);
    done({ ok: true });
  });

  on("sheetDelete", [20, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const before = viewersOf(camp, sheet.id);
    const r = deleteSheet(camp, sheet.id);
    if ("error" in r) return done(r);
    for (const tk of syncTokens(camp, sheet.id)) who.tokenUpdated(tk); // tokens of a deleted sheet are unlinked
    who.gcAssets(); // its portrait may no longer be used
    save();
    for (const c of before) c.socket.emit("sheetRemoved", sheet.id);
    done({ ok: true });
  });

  const pushContent = () => {
    for (const c of inCamp(camp)) c.socket.emit("content", visibleContent(camp, c.actor.isGm)); // players: not the hidden ones (batch 83)
  };
  on("contentAdd", [30, 10_000], (p, done) => {
    const r = addContent(camp, p.list, p.values, actor, p.hidden);
    if ("error" in r) return done(r);
    save();
    pushContent();
    done({ ok: true, id: r.entry.id });
  });
  on("contentUpdate", [30, 10_000], (p, done) => {
    const r = updateContent(camp, p.id, p.values, actor);
    if ("error" in r) return done(r);
    save();
    pushContent();
    done({ ok: true });
  });
  on("contentDelete", [30, 10_000], (p, done) => {
    const r = deleteContent(camp, p.id, actor);
    if ("error" in r) return done(r);
    save();
    pushContent();
    done({ ok: true });
  });
  // GM: show a library entry to the players or hide it (batch 83)
  on("contentHidden", [60, 10_000], (p, done) => {
    const r = setContentHidden(camp, p.id, p.hidden, actor);
    if ("error" in r) return done(r);
    save();
    pushContent();
    done({ ok: true });
  });
  on("contentToSheet", [30, 10_000], (p, done) => {
    const sheet = typeof p.sheetId === "string" ? sheetsOf(camp)[p.sheetId] : undefined;
    const r = contentToSheet(camp, p.id, p.sheetId, actor);
    if ("error" in r) return done(r);
    if (sheet) {
      for (const tk of syncTokens(camp, sheet.id)) who.tokenUpdated(tk);
      save();
      pushSheet(camp, sheet.id);
    }
    done({ ok: true });
  });

  // GM: a token on the map gets a character sheet of its own (name, HP and player come from the token)
  on("tokenSheet", [20, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const t = typeof p.tokenId === "string" ? camp.tokens[p.tokenId] : undefined;
    if (!t) return done({ error: "That token no longer exists" });
    if (t.sheetId && sheetsOf(camp)[t.sheetId]) return done({ error: "This token already has a sheet" });
    const hpNow = t.hp; // the new sheet starts at full HP: keep the HP the token has now
    const sheet = createSheetForToken(camp, t);
    if (!sheet) return done({ error: "No sheet could be made (choose a game engine in Settings, or the table has too many sheets)" });
    if (hpNow !== t.hp) hpToSheet(camp, t, hpNow, actor);
    save();
    pushSheet(camp, sheet.id);
    who.tokenUpdated(t);
    done({ ok: true, id: sheet.id });
  });

  // GM: copy a sheet (name gets " (copy)", nobody plays it yet). It keeps the picture of its saved token.
  on("sheetDuplicate", [20, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = duplicateSheet(camp, sheet);
    if ("error" in r) return done(r);
    const saved = (camp.library ?? []).find((x) => x.sheetId === sheet.id);
    if (!portraitOf(camp, r.sheet) && saved?.image) setPortrait(camp, r.sheet, saved.image);
    save();
    pushSheet(camp, r.sheet.id);
    done({ ok: true, id: r.sheet.id });
  });

  on("sheetToken", [20, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const view = viewOf(camp, sheet);
    if (!view) return done({ error: "This sheet's game engine is not available" });
    if (Object.values(camp.tokens).some((t) => t.sheetId === sheet.id)) {
      return done({ error: "This map already has a token for this sheet" });
    }
    // the picture and size of a saved token that follows this sheet, else the sheet's portrait
    const saved = (camp.library ?? []).find((x) => x.sheetId === sheet.id);
    const image = saved?.image || portraitOf(camp, sheet);
    const t = who.addToken({
      label: view.name.trim().slice(0, 20) || "Token", size: saved?.size ?? 1,
      ...(image ? { image } : {}),
      ...(saved ? { rot: saved.rot, flip: saved.flip } : {}),
    });
    if (!t) return done({ error: "The map has too many tokens" });
    const linked = linkToken(camp, t.id, sheet.id, actor); // HP, owner and name come from the sheet
    if ("error" in linked) return done(linked);
    save();
    who.tokenUpdated(linked.token);
    done({ ok: true, tokenId: t.id });
  });

  on("sheetPortraitClear", [20, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = setPortrait(camp, sheet, "");
    if ("error" in r) return done(r);
    who.gcAssets();
    save();
    pushSheet(camp, sheet.id);
    done({ ok: true });
  });

  on("linkToken", [30, 10_000], (p, done) => {
    if (!gmOnly(done)) return;
    const r = linkToken(camp, p.tokenId, p.sheetId, actor);
    if ("error" in r) return done(r);
    save();
    who.tokenUpdated(r.token);
    done({ ok: true });
  });

  on("sheetChanges", [6, 10_000], (p, done) => {
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = changeMany(camp, sheet, p.changes, actor);
    if ("error" in r) return done(r);
    for (const tk of syncTokens(camp, sheet.id)) who.tokenUpdated(tk); // the token follows the new HP
    save();
    pushSheet(camp, sheet.id);
    done({ ok: true, applied: r.applied, failed: r.failed });
  });

  on("sheetUse", [20, 10_000], (p, done) => {
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = useRow(camp, sheet, p, actor, (who.acc as { name?: string }).name); // a sheet without a name: the player's own name
    if ("error" in r) return done(r);
    who.postAction?.(r.text); // everybody sees who used what
    save();
    pushSheet(camp, sheet.id);
    done({ ok: true, removed: r.removed });
  });

  on("sheetRoll", [20, 10_000], (p, done) => {
    const sheet = sheetFor(p, done);
    if (!sheet) return;
    const r = rollFromSheet(camp, sheet, p.roll, p.adv, actor);
    if ("error" in r) return done(r);
    const to = p.gmOnly === true ? [...new Set([camp.gmId, actor.id])] : null;
    // the picture of the roller goes with the result (shown above the popup)
    const img = rollerImage(camp, sheet);
    const shown = img ? { ...r.rolled, img } : r.rolled;
    who.postRoll(to, shown);
    done({ ok: true, total: r.rolled.total });
  });
}

// For index.ts: a token's HP was edited. The sheet follows, everyone who sees the sheet is told, and the token
// is brought back in line with the sheet (the caller sends the token and saves).
export function tokenHpToSheet(camp: Campaign, t: Token, hp: number, actor: Actor) {
  if (hpToSheet(camp, t, hp, actor)) pushSheet(camp, t.sheetId as string);
}

// For index.ts (the upload route): tell everyone who sees the sheet that it changed
export function notifySheet(camp: Campaign, sheetId: string) {
  pushSheet(camp, sheetId);
}
