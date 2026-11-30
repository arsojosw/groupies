// The sheet engine: works with any ruleset (plain data). It never mentions a game system.
import { randomUUID } from "node:crypto";
import {
  FormulaError, applyAdvantage, collectRefs, evalFormula, parseFormula, planRoll,
  type RefFn,
} from "./formula";
import type {
  Change, FieldDef, LayoutNode, ListDef, Row, RollPlan, RollRef, Ruleset, Values,
} from "./types";

// ---------- index (built once per ruleset) ----------
type Index = {
  fields: Map<string, FieldDef>;
  derived: Map<string, { id: string; formula: string }>;
  lists: Map<string, ListDef>;
  totals: Map<string, { list: ListDef; sum: string }>;
  rolls: Map<string, { id: string; label: string; formula: string }>;
};
const cache = new WeakMap<Ruleset, Index>();

function indexOf(rs: Ruleset): Index {
  let ix = cache.get(rs);
  if (ix) return ix;
  ix = { fields: new Map(), derived: new Map(), lists: new Map(), totals: new Map(), rolls: new Map() };
  for (const f of rs.fields) ix.fields.set(f.id, f);
  for (const d of rs.derived) ix.derived.set(d.id, d);
  for (const l of rs.lists) {
    ix.lists.set(l.id, l);
    for (const t of l.totals ?? []) ix.totals.set(t.id, { list: l, sum: t.sum });
  }
  for (const r of rs.rolls) ix.rolls.set(r.id, r);
  cache.set(rs, ix);
  return ix;
}

// ---------- cleaning values ----------
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

function defaultOf(f: FieldDef): string | number | boolean {
  switch (f.type) {
    case "text":
    case "longtext":
      return f.default ?? "";
    case "number": {
      const d = f.default ?? 0;
      return Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, d));
    }
    case "check":
      return f.default ?? false;
    case "select":
      return f.default ?? f.options[0]?.value ?? "";
  }
}

export function cleanField(f: FieldDef, raw: unknown, fallback?: unknown): string | number | boolean {
  const fb = fallback === undefined ? defaultOf(f) : (fallback as string | number | boolean);
  switch (f.type) {
    case "text":
    case "longtext": {
      if (raw === null || raw === undefined) return fb;
      const limit = f.max ?? (f.type === "text" ? 200 : 8000);
      let s = String(raw).replace(CONTROL, "");
      if (f.type === "text") s = s.replace(/[\r\n]+/g, " ");
      return s.slice(0, limit);
    }
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return fb;
      const clamped = Math.min(f.max ?? 1_000_000, Math.max(f.min ?? -1_000_000, n));
      return Math.round(clamped * 100) / 100;
    }
    case "check":
      return raw === true || raw === 1 || raw === "true" || raw === "1";
    case "select": {
      const o = f.options.find((x) => x.value === raw || String(x.value) === String(raw));
      return o ? o.value : fb;
    }
  }
}

function cleanRow(ld: ListDef, raw: unknown, base?: Row): Row {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const idRaw = typeof src.id === "string" && /^[\w-]{1,40}$/.test(src.id) ? src.id : undefined;
  const row: Row = { id: base?.id ?? idRaw ?? randomUUID() };
  for (const c of ld.columns) row[c.id] = cleanField(c, src[c.id], base ? base[c.id] : undefined);
  return row;
}

export function defaultValues(rs: Ruleset): Values {
  const v: Values = {};
  for (const f of rs.fields) v[f.id] = defaultOf(f);
  for (const l of rs.lists) v[l.id] = [];
  return finalize(rs, v);
}

// Whatever comes in (a saved file, a request): returns a complete, safe set of values
export function sanitizeValues(rs: Ruleset, raw: unknown, base?: Values): Values {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const v: Values = {};
  for (const f of rs.fields) v[f.id] = cleanField(f, src[f.id], base?.[f.id] as unknown);
  for (const l of rs.lists) {
    const rows = Array.isArray(src[l.id]) ? (src[l.id] as unknown[]) : [];
    const seen = new Set<string>();
    const out: Row[] = [];
    for (const r of rows.slice(0, l.max)) {
      const row = cleanRow(l, r);
      if (seen.has(row.id)) row.id = randomUUID();
      seen.add(row.id);
      out.push(row);
    }
    v[l.id] = out;
  }
  return finalize(rs, v);
}

// ---------- scope: how @names get their numbers ----------
function numberOf(f: FieldDef | undefined, value: unknown): number | undefined {
  if (!f) return undefined;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (f.type === "select") {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function scopeOf(rs: Ruleset, values: Values) {
  const ix = indexOf(rs);
  const memo = new Map<string, number>();
  const busy = new Set<string>();

  const ref: RefFn = (name) => {
    const f = ix.fields.get(name);
    if (f) return numberOf(f, values[name] ?? defaultOf(f)) ?? 0;
    const hit = memo.get(name);
    if (hit !== undefined) return hit;
    const d = ix.derived.get(name);
    const t = ix.totals.get(name);
    if (!d && !t) throw new FormulaError(`Unknown @${name}`);
    if (busy.has(name)) throw new FormulaError(`Circular formula at @${name}`);
    busy.add(name);
    try {
      let v: number;
      if (d) v = evalFormula(d.formula, ref);
      else {
        const rows = (values[t!.list.id] as Row[]) ?? [];
        v = 0;
        for (const r of rows) v += evalFormula(t!.sum, refIn(t!.list, r));
      }
      v = Math.round(v * 100) / 100; // two decimals at most (0.1 + 0.2 never shows as 0.30000000000000004)
      memo.set(name, v);
      return v;
    } finally {
      busy.delete(name);
    }
  };

  // Inside a row, the row's own columns come first
  const refIn = (ld: ListDef, row: Row): RefFn => (name) => {
    const c = ld.columns.find((x) => x.id === name);
    if (c) return numberOf(c, row[name]) ?? 0;
    return ref(name);
  };

  return { ref, refIn };
}

export type Computed = { derived: Record<string, number>; errors: string[] };

export function computeDerived(rs: Ruleset, values: Values): Computed {
  const { ref } = scopeOf(rs, values);
  const derived: Record<string, number> = {};
  const errors: string[] = [];
  const ids = [...rs.derived.map((d) => d.id), ...rs.lists.flatMap((l) => (l.totals ?? []).map((t) => t.id))];
  for (const id of ids) {
    try {
      derived[id] = ref(id);
    } catch (e) {
      derived[id] = 0;
      errors.push(`${id}: ${(e as Error).message}`);
    }
  }
  return { derived, errors };
}

// A value the rest of the app reads through the ruleset's bindings (name, hp, hpMax, initiative)
export function boundValue(
  rs: Ruleset, values: Values, derived: Record<string, number>, key: keyof Ruleset["bindings"]
): string | number | undefined {
  const id = rs.bindings[key];
  if (!id) return undefined;
  if (id in derived) return derived[id];
  const v = values[id];
  return typeof v === "string" || typeof v === "number" ? v : undefined;
}

// "Lv 3 · Wizard · AC 12": the line shown in lists
export function summaryOf(rs: Ruleset, values: Values, derived: Record<string, number>): string {
  const parts: string[] = [];
  for (const s of rs.summary ?? []) {
    const raw = s.id in derived ? derived[s.id] : values[s.id];
    if (raw === undefined || raw === "" || typeof raw === "object") continue;
    const f = rs.fields.find((x) => x.id === s.id);
    const shown = f?.type === "select" ? f.options.find((o) => o.value === raw)?.label ?? raw : raw;
    parts.push(`${s.prefix ?? ""}${typeof shown === "boolean" ? (shown ? "yes" : "no") : shown}`);
  }
  return parts.join(" · ");
}

// Numbers with a "maxFormula" (current HP, used slots...) can never go above it
export function finalize(rs: Ruleset, values: Values, first?: string): Values {
  const out: Values = { ...values };
  // the field the player just changed is cut first, so the others keep their values
  const order = first ? [...rs.fields.filter((f) => f.id === first), ...rs.fields.filter((f) => f.id !== first)] : rs.fields;
  for (const f of order) {
    if (f.type !== "number" || !f.maxFormula) continue;
    try {
      const { ref } = scopeOf(rs, out); // fresh each time: an earlier cut can change a later limit
      const m = evalFormula(f.maxFormula, ref);
      const cur = out[f.id];
      if (typeof cur === "number" && cur > m) out[f.id] = Math.max(f.min ?? -Infinity, m);
    } catch {
      /* a bad limit never blocks saving */
    }
  }
  return out;
}

// ---------- changes from a player or the GM ----------
export function applyChange(rs: Ruleset, current: Values, change: Change): Values {
  const ix = indexOf(rs);
  const next: Values = { ...current };

  if ("list" in change) {
    const ld = ix.lists.get(change.list);
    if (!ld) throw new Error(`Unknown list ${change.list}`);
    const rows = [...((current[ld.id] as Row[]) ?? [])];
    if ("add" in change) {
      if (rows.length >= ld.max) throw new Error(`${ld.label} is full (${ld.max} rows)`);
      rows.push(cleanRow(ld, change.add));
    } else {
      const i = rows.findIndex((r) => r.id === change.row);
      if (i < 0) throw new Error("That row no longer exists");
      if ("remove" in change) rows.splice(i, 1);
      else {
        const col = ld.columns.find((c) => c.id === change.set);
        if (!col) throw new Error(`Unknown column ${change.set}`);
        rows[i] = { ...rows[i], [col.id]: cleanField(col, change.value, rows[i][col.id]) };
      }
    }
    next[ld.id] = rows;
    return finalize(rs, next);
  }

  const def = ix.fields.get(change.set);
  if (!def) throw new Error(`Unknown field ${change.set}`);
  next[def.id] = cleanField(def, change.value, current[def.id]);
  return finalize(rs, next, def.id);
}

// ---------- rolls ----------
export function resolveRoll(
  rs: Ruleset, values: Values, rr: RollRef, adv?: "adv" | "dis"
): { label: string; plan: RollPlan } {
  const ix = indexOf(rs);
  const { ref, refIn } = scopeOf(rs, values);
  let label: string;
  let plan: RollPlan;

  if ("list" in rr) {
    const ld = ix.lists.get(rr.list);
    const rd = ld?.rolls?.find((r) => r.id === rr.roll);
    if (!ld || !rd) throw new Error("Unknown roll button");
    const row = ((values[ld.id] as Row[]) ?? []).find((r) => r.id === rr.row);
    if (!row) throw new Error("That row no longer exists");
    const formula = String(row[rd.field] ?? "").trim();
    if (!formula) throw new FormulaError("No formula is set on this row");
    const title = String(row[ld.titleField ?? "name"] ?? "").trim();
    label = title ? `${title} (${rd.label})` : rd.label;
    plan = planRoll(formula, refIn(ld, row));
  } else {
    const rd = ix.rolls.get(rr.roll);
    if (!rd) throw new Error("Unknown roll");
    label = rd.label;
    plan = planRoll(rd.formula, ref);
  }
  if (adv) plan = applyAdvantage(plan, adv);
  return { label, plan };
}

// ---------- checking a ruleset (run in the self-test, and when loading a new one) ----------
export function validateRuleset(rs: Ruleset): string[] {
  const bad: string[] = [];
  const ix = indexOf(rs);
  const idOk = /^[A-Za-z][A-Za-z0-9_]*$/;
  const seen = new Set<string>();
  const claim = (id: string, what: string) => {
    if (!idOk.test(id)) bad.push(`${what} "${id}": ids use letters, digits and _ only`);
    if (seen.has(id)) bad.push(`${what} "${id}": id used twice`);
    seen.add(id);
  };
  rs.fields.forEach((f) => claim(f.id, "field"));
  rs.derived.forEach((d) => claim(d.id, "derived"));
  rs.lists.forEach((l) => {
    claim(l.id, "list");
    (l.totals ?? []).forEach((t) => claim(t.id, "total"));
  });

  const known = (id: string) => ix.fields.has(id) || ix.derived.has(id) || ix.totals.has(id);

  const checkFormula = (where: string, src: string, extra: Set<string> = new Set()) => {
    try {
      for (const r of collectRefs(parseFormula(src))) if (!known(r) && !extra.has(r)) bad.push(`${where}: unknown @${r}`);
    } catch (e) {
      bad.push(`${where}: ${(e as Error).message}`);
    }
  };

  for (const f of rs.fields) {
    if (f.type === "select") {
      if (f.options.length === 0) bad.push(`field ${f.id}: no options`);
      if (f.default !== undefined && !f.options.some((o) => o.value === f.default)) bad.push(`field ${f.id}: default is not an option`);
    }
    if (f.type === "number") {
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) bad.push(`field ${f.id}: min above max`);
      if (f.maxFormula) checkFormula(`field ${f.id} maxFormula`, f.maxFormula);
    }
  }
  for (const d of rs.derived) checkFormula(`derived ${d.id}`, d.formula);
  for (const l of rs.lists) {
    const cols = new Set(l.columns.map((c) => c.id));
    for (const t of l.totals ?? []) checkFormula(`total ${t.id}`, t.sum, cols);
    for (const r of l.rolls ?? []) if (!cols.has(r.field)) bad.push(`list ${l.id} roll ${r.id}: no column ${r.field}`);
    if (l.consumable && !(cols.has(l.consumable.flag) && cols.has(l.consumable.qty))) bad.push(`list ${l.id}: consumable needs two columns that exist`);
    if (l.titleField && !cols.has(l.titleField)) bad.push(`list ${l.id}: titleField is not a column`);
  }
  for (const r of rs.rolls) checkFormula(`roll ${r.id}`, r.formula);

  const walk = (n: LayoutNode, where: string) => {
    if (n.kind === "group" && n.badge && !known(n.badge)) bad.push(`${where}: badge uses unknown ${n.badge}`);
    if ((n.kind === "group" || n.kind === "grid") && n.showIf && !known(n.showIf)) bad.push(`${where}: showIf uses unknown ${n.showIf}`);
    if (n.kind === "group" || n.kind === "columns" || n.kind === "stack") n.items.forEach((x) => walk(x, where));
    else if (n.kind === "grid") n.fields.forEach((id) => known(id) || bad.push(`${where}: grid uses unknown ${id}`));
    else if (n.kind === "statrow") {
      (n.inputs ?? []).forEach((id) => ix.fields.has(id) || bad.push(`${where}: statrow input ${id} is not a stored field`));
      if (n.value && !known(n.value)) bad.push(`${where}: statrow value ${n.value} unknown`);
      if (n.roll && !ix.rolls.has(n.roll)) bad.push(`${where}: statrow roll ${n.roll} unknown`);
    } else if (n.kind === "import") { if (n.formats.length === 0) bad.push(`${where}: import needs at least one format`); }
    else if (n.kind === "list") ix.lists.has(n.id) || bad.push(`${where}: unknown list ${n.id}`);
  };
  for (const t of rs.tabs) t.items.forEach((n) => walk(n, `tab ${t.id}`));

  for (const [k, id] of Object.entries(rs.bindings)) if (id && !known(id)) bad.push(`binding ${k}: unknown ${id}`);
  for (const s of rs.summary ?? []) if (!known(s.id)) bad.push(`summary: unknown ${s.id}`);

  // Work out everything once with default values: catches circular formulas and maths errors
  const defaults = defaultValues(rs);
  bad.push(...computeDerived(rs, defaults).errors.map((e) => `calculation ${e}`));
  const { ref } = scopeOf(rs, defaults);
  for (const r of rs.rolls) {
    try {
      planRoll(r.formula, ref);
    } catch (e) {
      bad.push(`roll ${r.id}: ${(e as Error).message}`);
    }
  }
  return bad;
}
