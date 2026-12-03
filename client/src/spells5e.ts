// D&D 5e spells from the 5e.tools data in client/public/data/spells:
//   index.json   { "PHB": "spells-phb.json", ... }   the spell files by book
//   sources.json { "PHB": { "Fireball": { class: [{ name: "Wizard", source: "PHB" }, ...], classVariant: [...] } } }
// One spell becomes one row of the sheet's Spells list (name, level, school, casting time, range, components,
// duration, concentration, a roll, and the text). Used by the Library ("Spells") and the character wizard.
import { entriesText, isSrd, stripTags, type ImportPlan, type Val } from "./importDnd5e";

type Any = Record<string, any>;
export type ClassRef = { name: string; source: string };
export type SpellData = { spells: Any[]; classesOf: (s: Any) => ClassRef[] };

const BASE = "/data/spells/";
const getJson = async (url: string): Promise<any> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};
let cache: Promise<SpellData> | null = null;
// Every spell book listed in index.json (a missing file is skipped), and who can cast each spell (sources.json)
export function loadSpells(): Promise<SpellData> {
  cache ??= (async () => {
    const index = (await getJson(`${BASE}index.json`).catch(() => ({}))) as Record<string, string>;
    const lists = await Promise.all(Object.values(index).map((f) => getJson(`${BASE}${f}`).then((d) => (Array.isArray(d?.spell) ? d.spell : [])).catch(() => [])));
    const sources = (await getJson(`${BASE}sources.json`).catch(() => ({}))) as Record<string, Record<string, Any>>;
    const spells = (lists.flat() as Any[]).filter((s) => s && typeof s.name === "string" && typeof s.level === "number");
    const classesOf = (s: Any): ClassRef[] => {
      const e = sources[s.source]?.[s.name];
      return [...(e?.class ?? []), ...(e?.classVariant ?? [])].filter((c: Any) => c && typeof c.name === "string" && !c.definedInSource);
    };
    return { spells, classesOf };
  })();
  return cache;
}

// ---------------------------------------------------------------- text of the sheet's columns
const SCHOOL: Record<string, string> = {
  A: "Abjuration", C: "Conjuration", D: "Divination", E: "Enchantment", V: "Evocation", I: "Illusion", N: "Necromancy", T: "Transmutation",
};
export const schoolOf = (s: Any) => SCHOOL[String(s.school)] ?? String(s.school ?? "");
export const levelText = (n: number) => (n === 0 ? "Cantrip" : `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"} level`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
function timeOf(s: Any): string {
  const t = (s.time ?? [])[0];
  if (!t) return "";
  const unit = String(t.unit ?? "").replace("bonus", "bonus action");
  return `${plural(Number(t.number) || 1, unit)}${s.meta?.ritual ? " or ritual" : ""}${t.condition ? `, ${stripTags(String(t.condition))}` : ""}`;
}
function rangeOf(s: Any): string {
  const r = s.range ?? {};
  const d = r.distance ?? {};
  const dist = d.amount ? `${d.amount} ${d.type === "feet" ? "feet" : d.type === "miles" ? plural(d.amount, "mile").replace(/^\d+ /, "") : d.type}` : "";
  if (r.type === "point") return d.type === "self" ? "Self" : d.type === "touch" ? "Touch" : d.type === "sight" ? "Sight" : d.type === "unlimited" ? "Unlimited" : dist;
  if (["cone", "line", "cube", "sphere", "radius", "hemisphere", "cylinder", "emanation"].includes(r.type)) return `Self (${d.amount}-${d.type === "feet" ? "foot" : d.type} ${r.type})`;
  return r.type === "special" ? "Special" : dist || String(r.type ?? "");
}
function componentsOf(s: Any): string {
  const c = s.components ?? {};
  const out: string[] = [];
  if (c.v) out.push("V");
  if (c.s) out.push("S");
  if (c.m) out.push(`M (${typeof c.m === "string" ? c.m : stripTags(String(c.m.text ?? ""))})`);
  return out.join(", ");
}
function durationOf(s: Any): string {
  const d = (s.duration ?? [])[0];
  if (!d) return "";
  if (d.type === "instant") return "Instantaneous";
  if (d.type === "permanent") return (d.ends ?? []).includes("dispel") ? "Until dispelled" : "Permanent";
  if (d.type === "special") return "Special";
  if (d.type === "timed") {
    const t = `${plural(Number(d.duration?.amount) || 1, String(d.duration?.type ?? "round"))}`;
    return d.concentration ? `Concentration, up to ${t}` : t;
  }
  return String(d.type ?? "");
}
export const isConcentration = (s: Any) => (s.duration ?? []).some((d: Any) => d?.concentration);
// The Roll column: the spell's damage (or healing) dice, else its attack roll
function rollOf(s: Any): string {
  const text = JSON.stringify(s.entries ?? "");
  const dmg = text.match(/\{@damage ([^}|]+)/) ?? text.match(/\{@dice ([^}|]+)/);
  if (dmg) return dmg[1].replace(/\s+/g, "").replace(/×/g, "*").slice(0, 120);
  if (s.spellAttack?.length) return "1d20 + @spell_attack";
  return "";
}
export function spellRow(s: Any, prepared = true): Record<string, Val> {
  const higher = entriesText(s.entriesHigherLevel ?? "");
  const notes = `${entriesText(s.entries ?? "")}${higher ? `\n${higher}` : ""}`;
  return {
    name: String(s.name).slice(0, 80), level: Number(s.level) || 0, prepared,
    school: schoolOf(s).slice(0, 40), castTime: timeOf(s).slice(0, 60), range: rangeOf(s).slice(0, 60),
    components: componentsOf(s).slice(0, 80), duration: durationOf(s).slice(0, 60), concentration: isConcentration(s),
    roll: rollOf(s), notes: notes.length > 4000 ? `${notes.slice(0, 3999)}…` : notes,
  };
}
export const spellSummary = (s: Any) =>
  [levelText(Number(s.level) || 0) + (s.level ? ` ${schoolOf(s).toLowerCase()}` : ` (${schoolOf(s).toLowerCase()})`), timeOf(s), rangeOf(s), durationOf(s)].filter(Boolean).join(" · ");

// ---------------------------------------------------------------- one spell for the Library
export function planSpell(s: Any, values: Record<string, unknown>, classesOf: (s: Any) => ClassRef[], prepared = true): ImportPlan {
  const row = spellRow(s, prepared);
  const classes = [...new Set(classesOf(s).map((c) => c.name))];
  const lines: [string, string][] = [
    ["Spell", `${row.name} (${s.source})`],
    ["Level", `${levelText(Number(row.level))}${row.school ? `, ${row.school}` : ""}`],
    ["Casting", `${row.castTime} · ${row.range} · ${row.components}`],
    ["Duration", String(row.duration)],
  ];
  if (row.roll) lines.push(["Roll", String(row.roll)]);
  if (classes.length) lines.push(["Classes", classes.join(", ")]);
  const warnings: string[] = [];
  if (!isSrd(s)) warnings.unshift(`Not SRD: "${s.name}" (${s.source}) is not part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  const have = ((values.spells as Any[] | undefined) ?? []).some((r) => String(r?.name ?? "").toLowerCase() === String(s.name).toLowerCase());
  if (have) warnings.push(`"${s.name}" is already on the sheet: applying adds it again.`);
  return { kind: "statgen", title: `5e.tools spell: ${s.name}`, lines, warnings, set: [], lists: { spells: [row] } };
}

// ---------------------------------------------------------------- a class's spells, and how many it gets
// The spells of a class: the same book first (PHB Wizard: the PHB lists), else any edition of that class name
export function spellsOfClass(sd: SpellData, cls: ClassRef): Any[] {
  const exact = sd.spells.filter((s) => sd.classesOf(s).some((c) => c.name === cls.name && c.source === cls.source));
  if (exact.length) return exact;
  return sd.spells.filter((s) => sd.classesOf(s).some((c) => c.name === cls.name));
}
const HALF = [0, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5]; // 2014 paladin / ranger
const ART = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5]; // artificer, 2024 paladin / ranger
// The highest spell level a class can cast at a class level (0: none yet)
export function maxSpellLevel(cls: Any, level: number): number {
  const L = Math.max(1, Math.min(20, level));
  switch (cls?.casterProgression) {
    case "full": return Math.min(9, Math.ceil(L / 2));
    case "1/2": return HALF[L - 1];
    case "artificer": return ART[L - 1];
    case "pact": return Math.min(5, Math.ceil(L / 2));
    case "1/3": return L < 3 ? 0 : L < 7 ? 1 : L < 13 ? 2 : L < 19 ? 3 : 4;
    default: return 0;
  }
}
// How many cantrips and leveled spells the class picks at this level (null: the class says nothing)
export function spellCounts(cls: Any, level: number, values: Record<string, unknown>): { cantrips: number; spells: number | null; how: string } {
  const L = Math.max(1, Math.min(20, level));
  const at = (a: unknown) => (Array.isArray(a) ? Number(a[L - 1]) || 0 : null);
  const cantrips = at(cls?.cantripProgression) ?? 0;
  const fixed = Array.isArray(cls?.spellsKnownProgressionFixed) ? (cls.spellsKnownProgressionFixed as number[]).slice(0, L).reduce((a, b) => a + (Number(b) || 0), 0) : null;
  if (fixed !== null) return { cantrips, spells: fixed, how: "spells in your spellbook" };
  const known = at(cls?.spellsKnownProgression);
  if (known !== null) return { cantrips, spells: known, how: "spells known" };
  const prepared = at(cls?.preparedSpellsProgression);
  if (prepared !== null) return { cantrips, spells: prepared, how: "prepared spells" };
  if (typeof cls?.preparedSpells === "string") {
    // e.g. "<$level$> + <$wis_mod$>" or "<$level$> / 2 + <$cha_mod$>"
    const f = cls.preparedSpells as string;
    const ab = (f.match(/<\$(\w{3})_mod\$>/) ?? [])[1];
    const score = ab ? (Number(values[ab]) || 10) + (Number(values[`${ab}_bonus`]) || 0) : 10;
    const lv = /<\$level\$>\s*\/\s*2/.test(f) ? Math.floor(L / 2) : L;
    return { cantrips, spells: Math.max(1, lv + Math.floor((score - 10) / 2)), how: "prepared spells (level + modifier)" };
  }
  return { cantrips, spells: null, how: "" };
}
