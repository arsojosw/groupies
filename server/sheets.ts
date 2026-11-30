// Character sheets of a campaign: who may see and change what. No sockets here, so it is easy to test.
import { randomUUID } from "node:crypto";
import type { Campaign, Sheet } from "./store";
import { ENGINES, isEngineId, rulesetFor, type EngineId } from "./rulesets";
import { applyChange, boundValue, computeDerived, defaultValues, resolveRoll, sanitizeValues, summaryOf } from "./engine/sheet";
import { rollPlan, type Rolled } from "./engine/dice";
import type { Change, Row, Ruleset, Values } from "./engine/types";

export const MAX_SHEETS = 100; // per campaign
export const MAX_SHEET_BYTES = 256 * 1024; // one sheet, as saved
const MAX_LOCKS = 400;

export type Actor = { id: string; isGm: boolean };
export type Result<T = object> = ({ ok: true } & T) | { error: string };

// What a browser receives for one sheet
export type SheetView = {
  id: string; engine: string; ownerId: string | null;
  name: string; summary: string; hp: number | null; hpMax: number | null;
  values: Values; derived: Record<string, number>; locked: string[]; updatedAt: number;
};

export const sheetsOf = (camp: Campaign): Record<string, Sheet> => (camp.sheets ??= {});
export const engineOf = (camp: Campaign): EngineId => (isEngineId(camp.engine) ? camp.engine : "default");
export const rulesetOfCamp = (camp: Campaign): Ruleset | null => rulesetFor(engineOf(camp));

// A player who left the table no longer owns anything: the sheet goes back to the GM
export const ownerOf = (camp: Campaign, sheet: Sheet): string | null =>
  sheet.ownerId && camp.memberIds.includes(sheet.ownerId) ? sheet.ownerId : null;

// Players see and change only their own sheets. The GM sees and changes all of them.
// A sheet made for another engine stays saved but is hidden while another engine is selected.
export function canView(camp: Campaign, sheet: Sheet, actor: Actor): boolean {
  if (sheet.engine !== engineOf(camp)) return false;
  return actor.isGm || ownerOf(camp, sheet) === actor.id;
}

// ---------- engine choice ----------
export function engineInfo(camp: Campaign) {
  const rs = rulesetOfCamp(camp);
  return {
    engine: engineOf(camp), engines: ENGINES, attribution: rs?.attribution ?? null, bindings: rs?.bindings ?? {},
    ruleset: rs, // the screen is drawn from this
  };
}

export function setEngine(camp: Campaign, id: unknown): Result {
  if (!isEngineId(id)) return { error: "Unknown game engine" };
  camp.engine = id;
  return { ok: true };
}

// ---------- views ----------
export function viewOf(camp: Campaign, sheet: Sheet): SheetView | null {
  const rs = rulesetFor(sheet.engine);
  if (!rs) return null;
  const values = sanitizeValues(rs, sheet.values); // a ruleset that gained fields still opens old sheets
  const { derived } = computeDerived(rs, values);
  const num = (k: "hp" | "hpMax") => {
    const v = boundValue(rs, values, derived, k);
    return typeof v === "number" ? v : null;
  };
  return {
    id: sheet.id, engine: sheet.engine, ownerId: ownerOf(camp, sheet),
    name: String(boundValue(rs, values, derived, "name") ?? ""),
    summary: summaryOf(rs, values, derived), hp: num("hp"), hpMax: num("hpMax"),
    values, derived, locked: sheet.locked ?? [], updatedAt: sheet.updatedAt,
  };
}

export function visibleSheets(camp: Campaign, actor: Actor): SheetView[] {
  return Object.values(sheetsOf(camp))
    .filter((s) => canView(camp, s, actor))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((s) => viewOf(camp, s))
    .filter((v): v is SheetView => v !== null);
}

// ---------- changes ----------
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

// Checks the shape of a change that came from a browser
export function parseChange(raw: unknown): Change | null {
  if (!isObj(raw)) return null;
  if (typeof raw.list === "string") {
    if ("add" in raw) return isObj(raw.add) ? { list: raw.list, add: raw.add } : null;
    if (typeof raw.row !== "string") return null;
    if (raw.remove === true) return { list: raw.list, row: raw.row, remove: true };
    if (typeof raw.set === "string" && "value" in raw) return { list: raw.list, row: raw.row, set: raw.set, value: raw.value };
    return null;
  }
  if (typeof raw.set === "string" && "value" in raw) return { set: raw.set, value: raw.value };
  return null;
}

export function isLocked(sheet: Sheet, change: Change): boolean {
  const locked = sheet.locked ?? [];
  return locked.includes("*") || locked.includes("list" in change ? change.list : change.set);
}

export function changeSheet(camp: Campaign, sheet: Sheet, raw: unknown, actor: Actor): Result {
  if (!canView(camp, sheet, actor)) return { error: "You cannot change this sheet" };
  const rs = rulesetFor(sheet.engine);
  if (!rs) return { error: "This sheet's game engine is not available" };
  const change = parseChange(raw);
  if (!change) return { error: "That change is not valid" };
  if ("set" in change && !("list" in change) && rs.fields.find((f) => f.id === change.set)?.system) {
    return { error: "That cannot be changed here" };
  }
  if (!actor.isGm && isLocked(sheet, change)) return { error: "The GM locked this" };
  let next: Values;
  try {
    next = applyChange(rs, sheet.values, change);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (Buffer.byteLength(JSON.stringify(next)) > MAX_SHEET_BYTES) return { error: "This sheet is too large" };
  sheet.values = next;
  sheet.updatedAt = Date.now();
  return { ok: true };
}

// ---------- GM actions ----------
export function createSheet(camp: Campaign, ownerId: unknown): Result<{ sheet: Sheet }> {
  const rs = rulesetOfCamp(camp);
  if (!rs) return { error: "Choose a game engine in Settings first" };
  const sheets = sheetsOf(camp);
  if (Object.keys(sheets).length >= MAX_SHEETS) return { error: `A table can have ${MAX_SHEETS} sheets at most` };
  let owner: string | null = null;
  if (ownerId !== null && ownerId !== undefined && ownerId !== "") {
    if (typeof ownerId !== "string" || !camp.memberIds.includes(ownerId)) return { error: "That player is not at this table" };
    owner = ownerId;
  }
  const now = Date.now();
  const sheet: Sheet = { id: randomUUID(), engine: engineOf(camp), ownerId: owner, values: defaultValues(rs), createdAt: now, updatedAt: now };
  sheets[sheet.id] = sheet;
  return { ok: true, sheet };
}

// A copy of a sheet: same values (also the picture), "(copy)" added to the name, no owner, no locks.
export function duplicateSheet(camp: Campaign, src: Sheet): Result<{ sheet: Sheet }> {
  const rs = rulesetFor(src.engine);
  if (!rs) return { error: "This sheet's game engine is not available" };
  const sheets = sheetsOf(camp);
  if (Object.keys(sheets).length >= MAX_SHEETS) return { error: `A table can have ${MAX_SHEETS} sheets at most` };
  const now = Date.now();
  const sheet: Sheet = {
    id: randomUUID(), engine: src.engine, ownerId: null, values: structuredClone(src.values), createdAt: now, updatedAt: now,
  };
  const nameId = rs.bindings.name;
  if (nameId && typeof sheet.values[nameId] === "string" && sheet.values[nameId]) {
    const base = (sheet.values[nameId] as string).replace(/ \(copy\)$/, "");
    try { sheet.values = applyChange(rs, sheet.values, { set: nameId, value: `${base} (copy)` }); } catch { /* keep the old name */ }
  }
  sheets[sheet.id] = sheet;
  return { ok: true, sheet };
}

export function assignSheet(camp: Campaign, sheet: Sheet, ownerId: unknown): Result {
  if (ownerId === null || ownerId === undefined || ownerId === "") sheet.ownerId = null;
  else if (typeof ownerId === "string" && camp.memberIds.includes(ownerId)) sheet.ownerId = ownerId;
  else return { error: "That player is not at this table" };
  sheet.updatedAt = Date.now();
  return { ok: true };
}

// target: a field id, a list id, or "*" for the whole sheet
export function lockSheet(sheet: Sheet, target: unknown, locked: unknown): Result {
  const rs = rulesetFor(sheet.engine);
  if (!rs || typeof target !== "string") return { error: "That cannot be locked" };
  const known = target === "*" || rs.fields.some((f) => f.id === target) || rs.lists.some((l) => l.id === target);
  if (!known) return { error: "That cannot be locked" };
  const set = new Set(sheet.locked ?? []);
  if (locked === true) {
    if (set.size >= MAX_LOCKS) return { error: "Too many locks" };
    set.add(target);
  } else set.delete(target);
  sheet.locked = [...set];
  sheet.updatedAt = Date.now();
  return { ok: true };
}

export function deleteSheet(camp: Campaign, id: unknown): Result {
  const sheets = sheetsOf(camp);
  if (typeof id !== "string" || !sheets[id]) return { error: "That sheet no longer exists" };
  delete sheets[id];
  return { ok: true };
}

// ---------- rolling from a sheet ----------
// raw: { roll: "skill_stealth" } or { list, row, roll }. Whoever can see a sheet can roll from it.
export function rollFromSheet(
  camp: Campaign, sheet: Sheet, rawRoll: unknown, adv: unknown, actor: Actor
): Result<{ rolled: Rolled }> {
  if (!canView(camp, sheet, actor)) return { error: "You cannot roll from this sheet" };
  const rs = rulesetFor(sheet.engine);
  if (!rs) return { error: "This sheet's game engine is not available" };
  if (!isObj(rawRoll) || typeof rawRoll.roll !== "string") return { error: "Unknown roll" };
  const ref =
    typeof rawRoll.list === "string" && typeof rawRoll.row === "string"
      ? { list: rawRoll.list, row: rawRoll.row, roll: rawRoll.roll }
      : { roll: rawRoll.roll };
  const mode = adv === "adv" || adv === "dis" ? adv : undefined;
  try {
    const values = sanitizeValues(rs, sheet.values);
    const { label, plan } = resolveRoll(rs, values, ref, mode);
    const who = String(boundValue(rs, values, computeDerived(rs, values).derived, "name") ?? "").trim();
    const rolled = rollPlan(plan);
    rolled.label = who ? `${who}: ${label}` : label;
    return { ok: true, rolled };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// Several changes in one go (an import). Each one goes through changeSheet, so locks and limits apply to every one.
export const MAX_BATCH = 400;
export function changeMany(camp: Campaign, sheet: Sheet, raw: unknown, actor: Actor): Result<{ applied: number; failed: string[] }> {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "Nothing to change" };
  if (raw.length > MAX_BATCH) return { error: `At most ${MAX_BATCH} changes at once` };
  let applied = 0;
  const failed: string[] = [];
  for (const c of raw) {
    const r = changeSheet(camp, sheet, c, actor);
    if ("error" in r) {
      const what = isObj(c) ? String(c.set ?? c.list ?? "?") : "?";
      if (failed.length < 8) failed.push(`${what}: ${r.error}`);
    } else applied++;
  }
  return { ok: true, applied, failed };
}

// ---------- using up an item (potion, scroll, ammo...) ----------
// Takes 1 from the row's number; at 0 the row is removed. Returns the line for the chat.
export function useRow(camp: Campaign, sheet: Sheet, raw: unknown, actor: Actor, fallbackName?: string): Result<{ text: string; removed: boolean }> {
  if (!canView(camp, sheet, actor)) return { error: "You cannot use this" };
  const rs = rulesetFor(sheet.engine);
  if (!rs) return { error: "This sheet's game engine is not available" };
  if (!isObj(raw) || typeof raw.list !== "string" || typeof raw.row !== "string") return { error: "Unknown item" };
  const ld = rs.lists.find((l) => l.id === raw.list);
  const c = ld?.consumable;
  if (!ld || !c) return { error: "This cannot be used up" };
  const values = sanitizeValues(rs, sheet.values);
  const row = ((values[ld.id] as Row[]) ?? []).find((r) => r.id === raw.row);
  if (!row) return { error: "That item no longer exists" };
  if (row[c.flag] !== true) return { error: "That item is not consumable" };
  const qty = Math.floor(Number(row[c.qty]) || 0);
  if (qty < 1) return { error: "None left" };
  const change: Change =
    qty > 1 ? { list: ld.id, row: row.id, set: c.qty, value: qty - 1 } : { list: ld.id, row: row.id, remove: true };
  const r = changeSheet(camp, sheet, change, actor); // the GM's locks apply here too
  if ("error" in r) return r;
  const item = String(row[ld.titleField ?? "name"] ?? "").trim() || "an item";
  const who = String(boundValue(rs, values, computeDerived(rs, values).derived, "name") ?? "").trim();
  const left = qty - 1;
  const text = `${who || fallbackName || "Someone"} used ${item}${left > 0 ? ` (${left} left)` : " (the last one)"}`;
  return { ok: true, text, removed: left === 0 };
}

// ---------- portrait (the picture is uploaded by the GM; the server stores its address) ----------
export function portraitOf(camp: Campaign, sheet: Sheet): string {
  void camp;
  const rs = rulesetFor(sheet.engine);
  const id = rs?.bindings.portrait;
  const v = id ? sanitizeValues(rs as Ruleset, sheet.values)[id] : "";
  return typeof v === "string" ? v : "";
}

// url: an address of an uploaded file of this table, or "" to remove the picture
export function setPortrait(camp: Campaign, sheet: Sheet, url: string): Result {
  void camp;
  const rs = rulesetFor(sheet.engine);
  const id = rs?.bindings.portrait;
  if (!rs || !id) return { error: "This game engine has no portrait" };
  try {
    sheet.values = applyChange(rs, sheet.values, { set: id, value: url });
  } catch (e) {
    return { error: (e as Error).message };
  }
  sheet.updatedAt = Date.now();
  return { ok: true };
}
