// Run through index.ts. Casting a spell from a character sheet (D&D 5e): spends a spell slot and tells the table.
//   sheetCast { id, row, slot, force? }   anyone who can change the sheet
//     row: the spell's row in the "spells" list (level 1+; cantrips need no slot)
//     slot: 1-9 (a spell slot of that level, never below the spell's level), "pact" (a Pact Magic slot) or 0 (no slot)
//     no slot left (or slot 0): refused with { noSlot: true } unless force is true; then it is cast anyway:
//       the chat says it was cast, and when a player did it the GM also gets a whisper "... without a spell slot"
//   -> chat "Asta casts Charm Person at level 2" (+ "sheet" update to everyone who sees the sheet)
//     a cantrip (level 0) spends nothing: "Asta casts Light"
//   sheetRest { id, kind: "short" | "long", dice?, untilFull? }   anyone who can change the sheet
//     short: spends Hit Dice (dice = how many; untilFull = one by one until HP is full), each heals the roll + CON
//            modifier; Pact Magic slots and features that come back on a short rest are back
//     long:  HP to max, all Hit Dice back (SRD 5.2), all spell slots and Pact Magic slots back, features that come back on
//            a short or long rest are back, exhaustion -1, death saves cleared
//   -> chat "Asta takes a short rest: ..."
import type { Campaign, Sheet } from "./store";
import { rulesetFor } from "./rulesets";
import { boundValue, computeDerived, sanitizeValues } from "./engine/sheet";
import { canView, changeSheet, sheetsOf, type Actor, type Result } from "./sheets";
import { syncTokens } from "./sheetTokens";
import type { Token } from "./store";

type Any = Record<string, any>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const ORD = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

export function castSpell(
  camp: Campaign, sheet: Sheet, raw: unknown, actor: Actor, fallbackName?: string,
): Result<{ text: string; gmNote?: string }> | { error: string; noSlot: true } {
  if (!canView(camp, sheet, actor)) return { error: "You cannot use this sheet" };
  const rs = rulesetFor(sheet.engine);
  if (!rs || !rs.lists.some((l) => l.id === "spells") || !rs.fields.some((f) => f.id === "slots1_max")) return { error: "This game engine has no spell slots" };
  const p = (raw && typeof raw === "object" ? raw : {}) as Any;
  const values = sanitizeValues(rs, sheet.values);
  const row = ((values.spells as Any[]) ?? []).find((r) => r?.id === p.row);
  if (!row) return { error: "That spell is no longer on the sheet" };
  const spellLevel = Math.max(0, Math.min(9, Math.round(num(row.level))));
  if (spellLevel < 1) {
    const who0 = String(boundValue(rs, values, computeDerived(rs, values).derived, "name") ?? "").trim() || fallbackName || "Someone";
    return { ok: true, text: `${who0} casts ${String(row.name ?? "").trim() || "a cantrip"}${row.concentration === true ? " (concentration)" : ""}` };
  }
  const pact = p.slot === "pact";
  const hasPact = rs.fields.some((f) => f.id === "pact_slots_max");
  let at: number; // the level it is cast at
  let maxId = "", usedId = "";
  if (pact) {
    if (!hasPact) return { error: "This sheet has no Pact Magic slots" };
    at = Math.round(num(values.pact_level));
    if (num(values.pact_slots_max) < 1 || at < 1) return { error: "This sheet has no Pact Magic slots" };
    if (at < spellLevel) return { error: `Pact Magic slots are level ${at}: too low for a level ${spellLevel} spell` };
    maxId = "pact_slots_max"; usedId = "pact_slots_used";
  } else {
    at = Math.round(num(p.slot));
    if (at !== 0 && (at < spellLevel || at > 9)) return { error: `A level ${spellLevel} spell needs a slot of level ${spellLevel} or higher` };
    if (at > 0) { maxId = `slots${at}_max`; usedId = `slots${at}_used`; }
  }
  const left = maxId ? Math.max(0, num(values[maxId]) - num(values[usedId])) : 0;
  const force = p.force === true;
  if (left < 1 && !force) {
    return { error: at > 0 ? `No ${pact ? "Pact Magic" : `level ${at}`} spell slot left` : "No spell slot chosen", noSlot: true };
  }
  if (left >= 1) {
    const r = changeSheet(camp, sheet, { set: usedId, value: num(values[usedId]) + 1 }, actor); // the GM's locks apply
    if ("error" in r) return r;
  }
  const spell = String(row.name ?? "").trim() || "a spell";
  const who = String(boundValue(rs, values, computeDerived(rs, values).derived, "name") ?? "").trim() || fallbackName || "Someone";
  const lvl = Math.max(at, spellLevel);
  const how = left >= 1 ? (pact ? ` with a Pact Magic slot (${ORD[lvl]} level)` : ` at ${ORD[lvl]} level`) : ` at ${ORD[lvl]} level`;
  const text = `${who} casts ${spell}${how}${row.concentration === true ? " (concentration)" : ""}`;
  const gmNote = left < 1 && !actor.isGm ? `${who} cast ${spell} at ${ORD[lvl]} level without a spell slot` : undefined;
  return { ok: true, text, ...(gmNote ? { gmNote } : {}) };
}

// ---------------------------------------------------------------- rests
const roll = (sides: number) => 1 + Math.floor(Math.random() * sides);
export function takeRest(
  camp: Campaign, sheet: Sheet, raw: unknown, actor: Actor, fallbackName?: string, rnd: (sides: number) => number = roll,
): Result<{ text: string }> {
  if (!canView(camp, sheet, actor)) return { error: "You cannot use this sheet" };
  const rs = rulesetFor(sheet.engine);
  if (!rs || !rs.fields.some((f) => f.id === "hitDiceUsed")) return { error: "This game engine has no rests" };
  const p = (raw && typeof raw === "object" ? raw : {}) as Any;
  const kind = p.kind === "long" ? "long" : p.kind === "short" ? "short" : null;
  if (!kind) return { error: "Short or long rest?" };
  const values = sanitizeValues(rs, sheet.values);
  const d = computeDerived(rs, values).derived as Record<string, number>;
  const who = String(boundValue(rs, values, d, "name") ?? "").trim() || fallbackName || "Someone";
  const hpMax = num(d.hpMax);
  let hp = num(values.hp);
  const changes: Any[] = [];
  const parts: string[] = [];
  const setIf = (id: string, value: number) => { if (rs.fields.some((f) => f.id === id) && num(values[id]) !== value) changes.push({ set: id, value }); };
  // features with uses that come back on this rest
  const feats = (Array.isArray(values.features) ? values.features : []) as Any[];
  let back = 0;
  for (const r of feats) {
    if (num(r.used) > 0 && (r.recharge === "short" || (kind === "long" && r.recharge === "long"))) {
      changes.push({ list: "features", row: r.id, set: "used", value: 0 });
      back++;
    }
  }
  if (kind === "short") {
    // the Hit Dice left, biggest first (the sheet counts used dice; they are taken from the biggest)
    const pool: number[] = [];
    const add = (n: number, die: number) => { for (let i = 0; i < n; i++) pool.push(die); };
    add(num(values.level), num(values.hitDie) || 8);
    add(num(d.lv2), num(values.hitDie2) || 8);
    add(num(d.lv3), num(values.hitDie3) || 8);
    pool.sort((a, b) => b - a);
    const usedBefore = Math.min(pool.length, num(values.hitDiceUsed));
    const left = pool.slice(usedBefore);
    const want = p.untilFull === true ? left.length : Math.max(0, Math.min(left.length, Math.round(num(p.dice))));
    const con = num(d.con_mod);
    const rolls: string[] = [];
    let healed = 0, spent = 0;
    for (const die of left) {
      if (spent >= want) break;
      if (p.untilFull === true && hp >= hpMax) break;
      const r = rnd(die);
      const gain = Math.max(0, r + con);
      spent++;
      rolls.push(`d${die} ${r}`);
      const before = hp;
      hp = Math.min(hpMax, hp + gain);
      healed += hp - before;
    }
    if (spent) {
      changes.push({ set: "hp", value: hp }, { set: "hitDiceUsed", value: usedBefore + spent });
      parts.push(`spends ${spent} Hit ${spent === 1 ? "Die" : "Dice"} (${rolls.join(", ")}; ${con >= 0 ? "+" : ""}${con} CON each) and heals ${healed} HP (HP ${hp}/${hpMax})`);
    } else if (want > 0 || p.untilFull === true) parts.push(left.length ? `is already at full HP` : `has no Hit Dice left`);
    if (num(values.pact_slots_used) > 0) { setIf("pact_slots_used", 0); parts.push("Pact Magic slots are back"); }
  } else {
    setIf("hp", hpMax);
    setIf("hitDiceUsed", 0);
    for (let n = 1; n <= 9; n++) setIf(`slots${n}_used`, 0);
    setIf("pact_slots_used", 0);
    setIf("death_success", 0);
    setIf("death_fail", 0);
    const ex = num(values.exhaustion);
    if (ex > 0) setIf("exhaustion", ex - 1);
    parts.push(`HP ${hpMax}/${hpMax}, all Hit Dice and spell slots are back${ex > 0 ? `, exhaustion ${ex} → ${ex - 1}` : ""}`);
  }
  if (back) parts.push(`${back} feature${back === 1 ? "" : "s"} can be used again`);
  const failed: string[] = [];
  for (const c of changes) {
    const r = changeSheet(camp, sheet, c, actor); // the GM's locks apply
    if ("error" in r) failed.push(r.error);
  }
  if (failed.length && failed.length === changes.length) return { error: failed[0] };
  const text = `${who} takes a ${kind} rest${parts.length ? `: ${parts.join("; ")}` : ""}${failed.length ? " (some parts are locked by the GM)" : ""}`;
  return { ok: true, text };
}

type Sock = { on: (ev: string, cb: (...a: any[]) => void) => unknown };
type Ack = (r: unknown) => void;
export function registerCastHandlers(socket: Sock, ctx: {
  camp: Campaign; acc: { id: string; name?: string }; isGm: boolean;
  save: () => void; changed: (sheetId: string) => void;
  postAction: (text: string) => void; whisperGm: (text: string) => void;
  tokenUpdated?: (t: Token) => void; // a rest changed HP: the sheet's tokens show it
}) {
  const actor: Actor = { id: ctx.acc.id, isGm: ctx.isGm };
  let count = 0, since = Date.now();
  socket.on("sheetCast", (a: unknown, b: unknown) => {
    const ack: Ack = typeof b === "function" ? (b as Ack) : () => {};
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    if (++count > 20) return ack({ error: "Too fast, wait a moment" });
    try {
      const p = (a && typeof a === "object" ? a : {}) as Any;
      const sheet = typeof p.id === "string" ? sheetsOf(ctx.camp)[p.id] : undefined;
      if (!sheet) return ack({ error: "That sheet no longer exists" });
      const r = castSpell(ctx.camp, sheet, p, actor, ctx.acc.name);
      if ("error" in r) return ack(r);
      ctx.save();
      ctx.changed(sheet.id);
      ctx.postAction(r.text);
      if (r.gmNote) ctx.whisperGm(r.gmNote);
      ack({ ok: true });
    } catch (e) {
      console.error("sheetCast:", e);
      ack({ error: "Something went wrong" });
    }
  });
  socket.on("sheetRest", (a: unknown, b: unknown) => {
    const ack: Ack = typeof b === "function" ? (b as Ack) : () => {};
    const now = Date.now();
    if (now - since > 10_000) { since = now; count = 0; }
    if (++count > 20) return ack({ error: "Too fast, wait a moment" });
    try {
      const p = (a && typeof a === "object" ? a : {}) as Any;
      const sheet = typeof p.id === "string" ? sheetsOf(ctx.camp)[p.id] : undefined;
      if (!sheet) return ack({ error: "That sheet no longer exists" });
      const r = takeRest(ctx.camp, sheet, p, actor, ctx.acc.name);
      if ("error" in r) return ack(r);
      ctx.save();
      ctx.changed(sheet.id);
      for (const tk of syncTokens(ctx.camp, sheet.id)) ctx.tokenUpdated?.(tk); // tokens follow the sheet's new HP
      ctx.postAction(r.text);
      ack({ ok: true, text: r.text });
    } catch (e) {
      console.error("sheetRest:", e);
      ack({ error: "Something went wrong" });
    }
  });
}
