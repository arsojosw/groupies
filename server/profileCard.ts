// Profile cards (batch 85): the 🪪 button on a character sheet shows a big "player profile" card of that character
// (the look of the design "Player Profile Card"): name, level, class, HP bar, the six ability scores and the picture.
// The picture: the sheet's portrait when it has one, else the picture of a token that follows the sheet, else none.
// Before it shows, the player chooses: show it to everyone at the table, or only on their own screen.
//
// Socket events (registered by index.ts through registerProfileCardHandlers):
//   profileCard { sheetId, broadcast, backstory }   the sheet's player or the GM -> { ok, card }
//                                         backstory (GM only, batch 87): the card shows the sheet's Backstory text in
//                                         place of level, class, HP and ability scores (if the sheet has one)
//                                         broadcast: everyone at the table gets "profileCard" (card), and the chat
//                                         gets "<name> shows the profile card of <character>"
import type { Campaign } from "./store";
import { canView, portraitOf, sheetsOf, viewOf, type Actor } from "./sheets";
import { rollerImage } from "./sheetTokens";
import { ENGINES } from "./rulesets";

export type ProfileCard = {
  id: string; // a new one each time it is shown
  sheetId: string;
  name: string;
  system: string; // "D&D 5e"
  level: number | null;
  className: string; subclass: string; ancestry: string;
  ac: number | null;
  hp: number | null; hpMax: number | null;
  abilities: { abbr: string; name: string; score: number; mod: string }[]; // empty outside D&D 5e
  summary: string; // the sheet's one-line summary (other game systems)
  image: string; imageFrom: "sheet" | "token" | "none";
  backstory?: string; // batch 87: shown in place of the stats
  creature: boolean; // batch 86: no player plays this sheet (an NPC or monster of the GM)
  by: string; // who showed it
  shared: boolean; // shown to everyone
};

const ABILITIES = [["str", "STR", "Strength"], ["dex", "DEX", "Dexterity"], ["con", "CON", "Constitution"],
  ["int", "INT", "Intelligence"], ["wis", "WIS", "Wisdom"], ["cha", "CHA", "Charisma"]] as const;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 60): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const signed = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

export function cardOf(camp: Campaign, sheetId: unknown, actor: Actor, by: string, shared: boolean, story = false):
  { ok: true; card: ProfileCard } | { error: string } {
  const sheet = typeof sheetId === "string" ? sheetsOf(camp)[sheetId] : undefined;
  if (!sheet || !canView(camp, sheet, actor)) return { error: "That character sheet is not yours" };
  const view = viewOf(camp, sheet);
  if (!view) return { error: "That character sheet cannot be read" };
  const all: Record<string, unknown> = { ...view.values, ...view.derived };
  const dnd = sheet.engine === "dnd5e";
  const abilities = !dnd ? [] : ABILITIES.map(([id, abbr, name]) => {
    const score = num(all[`${id}_score`]) ?? num(all[id]) ?? 10;
    const mod = num(all[`${id}_mod`]) ?? Math.floor((score - 10) / 2);
    return { abbr, name, score, mod: signed(mod) };
  });
  const portrait = portraitOf(camp, sheet).slice(0, 500);
  const backstory = story && actor.isGm ? str(view.values.backstory, 4000) : "";
  const image = (portrait || rollerImage(camp, sheet) || "").slice(0, 500);
  return {
    ok: true,
    card: {
      id: `${sheet.id}:${Date.now()}`, sheetId: sheet.id,
      name: view.name.slice(0, 80) || "Unnamed",
      system: ENGINES.find((e) => e.id === sheet.engine)?.name ?? sheet.engine,
      level: dnd ? num(all.totalLevel) ?? num(all.level) : null,
      className: dnd ? str(all.className) : "", subclass: dnd ? str(all.subclass) : "", ancestry: dnd ? str(all.ancestry) : "",
      ac: dnd ? num(all.ac) : null,
      hp: view.hp, hpMax: view.hpMax,
      abilities,
      summary: str(view.summary, 160),
      image, imageFrom: portrait ? "sheet" : image ? "token" : "none",
      ...(backstory ? { backstory } : {}),
      creature: !view.ownerId,
      by: by.slice(0, 60), shared,
    },
  };
}

type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };

export function registerProfileCardHandlers(socket: Sock, ctx: {
  camp: Campaign; acc: { id: string; name: string }; isGm: boolean;
  toAll: (ev: string, payload: unknown) => void; // everyone at the table
  postAction: (text: string) => void; // a line in the chat
}) {
  const actor: Actor = { id: ctx.acc.id, isGm: ctx.isGm };
  let since = 0, count = 0;
  const tooFast = () => {
    const now = Date.now();
    if (now - since > 20_000) { since = now; count = 0; }
    return ++count > 6; // 6 cards per 20 seconds
  };
  socket.on("profileCard", (p: unknown, cb: unknown) => {
    const done = typeof cb === "function" ? (cb as (r: unknown) => void) : () => {};
    if (tooFast()) return done({ error: "Too many cards, wait a moment" });
    const q = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    const shared = q.broadcast === true;
    let r: ReturnType<typeof cardOf>;
    try { r = cardOf(ctx.camp, q.sheetId, actor, ctx.acc.name, shared, q.backstory === true); }
    catch (e) { console.error("profileCard:", e); return done({ error: "Something went wrong" }); }
    if ("error" in r) return done(r);
    if (shared) {
      ctx.toAll("profileCard", r.card);
      ctx.postAction(`${ctx.acc.name} shows the profile card of ${r.card.name}`);
    }
    done(r);
  });
}
