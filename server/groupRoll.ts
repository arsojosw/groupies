// Group rolls (GM): everyone's character rolls the same thing against one number.
//   D&D 5e:  an ability check, a saving throw or a skill check against a DC, rolled from each character sheet
//   other games: one die (d4 ... d100) against a target number
//   initiative (both): no DC; each result goes into the initiative list (started first if it is not running)
// The pop-up (client GroupRoll.tsx) shows up to 7 characters: the player tokens on the open map, with the sheet's
// picture (or the token's). Everybody sees it; a player has a Roll button only on their own character, the GM on all.
// Each roll goes to the chat like any roll (3D dice, log); when everyone has rolled the chat gets the outcome.
//
// Socket events (registered by index.ts through registerGroupRollHandlers):
//   groupRollSetup ()                        GM: what can be rolled here  -> { engine, people, abilities, skills }
//   groupRollStart { mode, key?, sides?, dc, tokenIds? } GM: starts one (replaces the one open) -> everyone "groupRoll"
//                                            tokenIds: who rolls (the GM may take some out); 2 to 7 characters
//   groupRollRoll  { id, tokenId }            the token's player or the GM: rolls for that character
//   groupRollClose ()                         GM: closes it for everyone ("groupRoll" null)
//   groupRollHello ()                         anyone (on connect): the open group roll, or null
import { randomUUID } from "node:crypto";
import type { Campaign, Roll } from "./store";
import { engineOf, rollFromSheet, rulesetOfCamp, sheetsOf, viewOf, portraitOf, type Actor } from "./sheets";

export const MAX_PEOPLE = 7;
export const MIN_PEOPLE = 2;
const DICE = [4, 6, 8, 10, 12, 20, 100];
type Mode = "check" | "save" | "skill" | "dice" | "initiative";
export type Person = {
  tokenId: string; sheetId?: string; ownerId: string; name: string; image?: string;
  total?: number; success?: boolean;
};
export type GroupRoll = {
  id: string; mode: Mode; key?: string; sides: number; dc: number;
  title: string; target: string; // "Group Athletics check", "DC 15"
  people: Person[]; done: boolean; outcome?: string; startedAt: number;
};
type Any = Record<string, unknown>;
type Result<T> = ({ ok: true } & T) | { error: string };

const open = new Map<string, GroupRoll>(); // campaign id -> the open group roll
export const groupRollOf = (camp: Campaign) => open.get(camp.id) ?? null;

// The characters: player tokens on the open map (not hidden), the ones with a sheet first, at most 7
export function peopleOf(camp: Campaign): Person[] {
  return candidatesOf(camp).slice(0, MAX_PEOPLE);
}
// Every player token on the open map that could roll (the GM picks up to 7 of them)
export function candidatesOf(camp: Campaign): Person[] {
  const players = new Set(camp.memberIds);
  const sheets = sheetsOf(camp);
  const tokens = Object.values(camp.maps[camp.activeMapId]?.tokens ?? {})
    .filter((t) => t.ownerId && players.has(t.ownerId) && !t.hidden)
    .sort((a, b) => Number(!!(b.sheetId && sheets[b.sheetId])) - Number(!!(a.sheetId && sheets[a.sheetId])));
  return tokens.map((t) => {
    const sheet = t.sheetId ? sheets[t.sheetId] : undefined;
    const name = (sheet && viewOf(camp, sheet)?.name.trim()) || t.label || "Someone";
    const image = (sheet && portraitOf(camp, sheet)) || t.image || undefined;
    return { tokenId: t.id, ...(sheet ? { sheetId: sheet.id } : {}), ownerId: t.ownerId as string, name, ...(image ? { image } : {}) };
  });
}

// What the GM can choose: D&D 5e abilities and skills come from the ruleset's rolls (check_str, save_str, skill_...)
export function setupOf(camp: Campaign) {
  const rs = rulesetOfCamp(camp);
  const dnd = engineOf(camp) === "dnd5e" && !!rs;
  const rolls = dnd ? rs.rolls : [];
  return {
    engine: dnd ? "dnd5e" : "default",
    people: candidatesOf(camp).map((p) => ({ tokenId: p.tokenId, name: p.name })),
    min: MIN_PEOPLE, max: MAX_PEOPLE,
    abilities: rolls.filter((r) => r.id.startsWith("check_")).map((r) => ({ id: r.id.slice(6), name: r.label.replace(/ check$/, "") })),
    skills: rolls.filter((r) => r.id.startsWith("skill_")).map((r) => ({ id: r.id.slice(6), name: r.label })),
    dice: DICE,
  };
}

// initDie: the initiative die of the table (Settings), for games without a sheet initiative
export function startGroupRoll(camp: Campaign, raw: unknown, initDie = 20): Result<{ gr: GroupRoll }> {
  const p = (raw && typeof raw === "object" ? raw : {}) as Any;
  const setup = setupOf(camp);
  const init = p.mode === "initiative";
  const dc = init ? 0 : Math.round(Number(p.dc));
  if (!init && (!Number.isFinite(dc) || dc < 1 || dc > 999)) return { error: "Choose a DC / target number (1-999)" };
  let people: Person[];
  if (Array.isArray(p.tokenIds)) {
    const want = new Set(p.tokenIds.filter((x): x is string => typeof x === "string"));
    people = candidatesOf(camp).filter((x) => want.has(x.tokenId));
  } else people = peopleOf(camp);
  if (people.length < MIN_PEOPLE) return { error: `A group roll needs at least ${MIN_PEOPLE} player characters on this map` };
  if (people.length > MAX_PEOPLE) return { error: `At most ${MAX_PEOPLE} characters in one group roll` };
  let mode: Mode, key: string | undefined, sides = 20, title: string;
  if (init) {
    mode = "initiative";
    sides = setup.engine === "dnd5e" ? 20 : DICE.includes(initDie) ? initDie : 20;
    title = "Group initiative";
  } else if (setup.engine === "dnd5e") {
    if (p.mode !== "check" && p.mode !== "save" && p.mode !== "skill") return { error: "Choose an ability check, a saving throw or a skill check" };
    mode = p.mode;
    key = String(p.key ?? "");
    const list = mode === "skill" ? setup.skills : setup.abilities;
    const what = list.find((x) => x.id === key);
    if (!what) return { error: mode === "skill" ? "Choose a skill" : "Choose an ability" };
    title = mode === "save" ? `Group ${what.name} saving throw` : `Group ${what.name} check`;
  } else {
    mode = "dice";
    sides = Math.round(Number(p.sides));
    if (!DICE.includes(sides)) return { error: "Choose a die" };
    title = `Group roll d${sides}`;
  }
  const gr: GroupRoll = {
    id: randomUUID(), mode, ...(key ? { key } : {}), sides, dc, title,
    target: init ? (setup.engine === "dnd5e" ? "d20 + initiative" : `d${sides}`) : setup.engine === "dnd5e" ? `DC ${dc}` : `Target ${dc}`, people, done: false, startedAt: Date.now(),
  };
  open.set(camp.id, gr);
  return { ok: true, gr };
}

// One character rolls. Returns the roll for the chat, and the outcome line when it was the last one.
export function rollFor(
  camp: Campaign, raw: unknown, actor: Actor, rnd: (sides: number) => number = (s) => 1 + Math.floor(Math.random() * s),
): Result<{ gr: GroupRoll; who: string; roll: Roll & { img?: string }; outcome?: string }> {
  const gr = open.get(camp.id);
  const p = (raw && typeof raw === "object" ? raw : {}) as Any;
  if (!gr || gr.id !== p.id) return { error: "This group roll is over" };
  const who = gr.people.find((x) => x.tokenId === p.tokenId);
  if (!who) return { error: "That character is not in this group roll" };
  if (!actor.isGm && who.ownerId !== actor.id) return { error: "That is not your character" };
  if (who.total !== undefined) return { error: `${who.name} has already rolled` };
  const init = gr.mode === "initiative";
  const vs = init ? "" : ` vs ${gr.target}`;
  let roll: Roll;
  const sheet = who.sheetId ? sheetsOf(camp)[who.sheetId] : undefined;
  if (gr.mode !== "dice" && sheet && (!init || sheet.engine === "dnd5e")) {
    // from the character sheet: its modifiers apply
    // (the right to roll for this character was checked above, so the sheet is read as the GM would)
    const r = rollFromSheet(camp, sheet, { roll: init ? "initiative" : `${gr.mode}_${gr.key}` }, undefined, { id: actor.id, isGm: true });
    if ("error" in r) return r;
    roll = r.rolled as Roll;
  } else {
    // no sheet (or not D&D): the plain die
    const v = rnd(gr.sides);
    roll = { formula: `1d${gr.sides}`, rolls: [v], sides: gr.sides, keep: [true], total: v, label: `${who.name}: ${gr.mode === "dice" ? `d${gr.sides}` : init ? "Initiative" : gr.title.replace(/^Group /, "")}` };
  }
  who.total = roll.total;
  if (!init) who.success = roll.total >= gr.dc;
  const shown = { ...roll, label: `${roll.label ?? who.name}${vs}${init ? "" : who.success ? " ✔" : " ✘"}`, ...(who.image ? { img: who.image } : {}) };
  let outcome: string | undefined;
  if (gr.people.every((x) => x.total !== undefined)) {
    gr.done = true;
    if (init) {
      const order = [...gr.people].sort((a, b) => (b.total as number) - (a.total as number));
      outcome = `Group initiative: ${order.map((x) => `${x.name} ${x.total}`).join(", ")}`;
      gr.outcome = outcome;
      return { ok: true, gr, who: who.tokenId, roll: shown, outcome };
    }
    const ok = gr.people.filter((x) => x.success).length, n = gr.people.length;
    const list = gr.people.map((x) => `${x.name} ${x.total}${x.success ? " ✔" : " ✘"}`).join(", ");
    // D&D 5e group check: the group succeeds when at least half succeed. Saving throws stay one by one.
    const verdict = gr.mode === "check" || gr.mode === "skill" ? (ok * 2 >= n ? " - the group succeeds" : " - the group fails") : "";
    outcome = `${gr.title} (${gr.target}): ${ok} of ${n} ${gr.mode === "save" ? "saved" : "succeeded"}${verdict}. ${list}`;
    gr.outcome = outcome;
  }
  return { ok: true, gr, who: who.tokenId, roll: shown, ...(outcome ? { outcome } : {}) };
}

export function closeGroupRoll(camp: Campaign) {
  open.delete(camp.id);
}

type Sock = { on: (ev: string, fn: (...a: unknown[]) => void) => void };
type Ack = (r: unknown) => void;
export function registerGroupRollHandlers(socket: Sock, ctx: {
  camp: Campaign; acc: { id: string; name: string }; isGm: boolean;
  toAll: (ev: string, payload: unknown) => void; // everyone at the table
  postRoll: (roll: Roll) => void; // to the chat (3D dice, log)
  postAction: (text: string) => void;
  // the initiative list of the open map (index.ts): start it if needed, put a value in, the table's die
  initiative?: { ensure: () => boolean; set: (tokenId: string, value: number) => void; die: () => number };
}) {
  const actor: Actor = { id: ctx.acc.id, isGm: ctx.isGm };
  let since = 0, count = 0;
  const tooFast = () => {
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    return ++count > 30;
  };
  const ackOf = (a: unknown, b: unknown): Ack => (typeof b === "function" ? (b as Ack) : typeof a === "function" ? (a as Ack) : () => {});
  const safe = (name: string, fn: (p: unknown, ack: Ack) => void) =>
    socket.on(name, (a: unknown, b: unknown) => {
      const ack = ackOf(a, b);
      if (tooFast()) return ack({ error: "Too fast, wait a moment" });
      try { fn(typeof a === "function" ? undefined : a, ack); }
      catch (e) { console.error(name + ":", e); ack({ error: "Something went wrong" }); }
    });

  safe("groupRollHello", (_p, ack) => ack(groupRollOf(ctx.camp)));
  safe("groupRollSetup", (_p, ack) => {
    if (!ctx.isGm) return ack({ error: "Only the GM starts a group roll" });
    ack({ ok: true, ...setupOf(ctx.camp), initiative: !!ctx.initiative });
  });
  safe("groupRollStart", (p, ack) => {
    if (!ctx.isGm) return ack({ error: "Only the GM starts a group roll" });
    const isInit = !!p && typeof p === "object" && (p as Any).mode === "initiative";
    if (isInit && !ctx.initiative) return ack({ error: "Initiative is not available" });
    const r = startGroupRoll(ctx.camp, p, ctx.initiative?.die() ?? 20);
    if ("error" in r) return ack(r);
    if (isInit && ctx.initiative?.ensure()) ctx.postAction("Initiative started");
    ctx.toAll("groupRoll", r.gr);
    ctx.postAction(`${r.gr.title} (${r.gr.target}): ${r.gr.people.map((x) => x.name).join(", ")}`);
    ack({ ok: true });
  });
  safe("groupRollRoll", (p, ack) => {
    const r = rollFor(ctx.camp, p, actor);
    if ("error" in r) return ack(r);
    ctx.postRoll(r.roll);
    if (r.gr.mode === "initiative") ctx.initiative?.set(r.who, r.roll.total);
    ctx.toAll("groupRoll", r.gr);
    if (r.outcome) ctx.postAction(r.outcome);
    ack({ ok: true, total: r.roll.total });
  });
  safe("groupRollClose", (_p, ack) => {
    if (!ctx.isGm) return ack({ error: "Only the GM closes it" });
    closeGroupRoll(ctx.camp);
    ctx.toAll("groupRoll", null);
    ack({ ok: true });
  });
}
