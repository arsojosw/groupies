// Classes, subclasses, races (species) and backgrounds from the self-hosted 5e.tools data (client/public/data):
//   /data/class/index.json  (+ class-*.json)     /data/races.json     /data/backgrounds.json
// Loaded once per browser tab. Each choice becomes an ImportPlan (the same preview + Apply as the importers).
import { entriesText, isSrd, stripTags, type ImportPlan, type Val } from "./importDnd5e";
import { coinChanges, equipmentOf, planEquipment, type ItemData } from "./items5e";
import { optionProgressions, optionRows, type FeatData } from "./feats5e";

// Starting equipment to add with a class (class 1 only) or a background: the item data (null while it loads),
// the A / B choice per group, and whether to add it at all.
export type EquipChoice = { data: ItemData | null; choice: Record<number, string>; on: boolean };
function addEquipment(e: Any, eq: EquipChoice | undefined, values: Record<string, unknown>, set: [string, Val][],
  lines: [string, string][], warnings: string[]): Record<string, Val>[] {
  const groups = equipmentOf(e);
  if (!groups.length) return [];
  if (!eq?.on) {
    lines.push(["Starting equipment", "not added (ticked off)"]);
    return [];
  }
  const p = planEquipment(eq.data, groups, eq.choice);
  for (const c of coinChanges(p.cp, values)) set.push(c);
  const gold = p.cp ? `${Math.round(p.cp) / 100} gp` : "";
  lines.push(["Starting equipment", [p.rows.map((r) => (Number(r.qty) > 1 ? `${r.qty} ${r.name}` : r.name)).join(", "), gold && `coins +${gold}`].filter(Boolean).join("; ") || "nothing"]);
  if (p.todo.length) warnings.push(`Pick yourself and add from the Items tab: ${p.todo.join(", ")}.`);
  if (!eq.data) warnings.push("Item data is still loading (or items-base.json / items.json are missing): items are added by name only.");
  else if (p.missing.length) warnings.push(`Not found in the item data, added by name only: ${p.missing.join(", ")}.`);
  warnings.push("Starting items go to Inventory (the ones already there stay); coins are added to the coins you have.");
  return p.rows;
}

type Any = Record<string, any>;
export type RefKind = "class" | "race" | "background";
export type RefData = { classes: Any[]; subclasses: Any[]; classFeatures: Any[]; subclassFeatures: Any[]; races: Any[]; subraces: Any[]; backgrounds: Any[] };

const CLASS_FALLBACK = ["artificer", "barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"]
  .map((c) => `class-${c}.json`);

async function getJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url);
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    return await r.json();
  } catch {
    return null;
  }
}

let cache: Promise<RefData> | null = null;
export function loadReference(): Promise<RefData> {
  cache ??= (async () => {
    const out: RefData = { classes: [], subclasses: [], classFeatures: [], subclassFeatures: [], races: [], subraces: [], backgrounds: [] };
    const index = (await getJson("/data/class/index.json")) as Record<string, string> | null;
    const files = index && typeof index === "object" ? Object.values(index).filter((f) => typeof f === "string") : CLASS_FALLBACK;
    const classFiles = await Promise.all(files.map((f) => getJson(`/data/class/${f}`)));
    for (const d of classFiles) {
      if (!d) continue;
      out.classes.push(...(d.class ?? []));
      out.subclasses.push(...(d.subclass ?? []));
      out.classFeatures.push(...(d.classFeature ?? []));
      out.subclassFeatures.push(...(d.subclassFeature ?? []));
    }
    const [races, bgs] = await Promise.all([getJson("/data/races.json"), getJson("/data/backgrounds.json")]);
    out.races = races?.race ?? [];
    out.subraces = (races?.subrace ?? []).filter((s: Any) => s.name);
    out.backgrounds = bgs?.background ?? [];
    return out;
  })();
  return cache;
}

// An entry that 5e.tools stores as a copy of another one: the other one's data with this one's own fields on top
// (its small changes, "_mod", are not applied). SRD marks are always the entry's own.
export function resolve(e: Any, all: Any[]): { e: Any; note?: string } {
  if (!e?._copy) return { e };
  const c = e._copy;
  const base = all.find((x) => x !== e && x.name === c.name && (!c.source || x.source === c.source) && (!c.className || x.className === c.className) && (!c.classSource || x.classSource === c.classSource));
  if (!base) return { e };
  const { _copy, _mod, ...own } = e;
  void _copy;
  const merged = { ...resolve(base, all).e, ...own, srd: own.srd, srd52: own.srd52 };
  return { e: merged, note: _mod ? `Built from "${base.name}" (${base.source}); some changes of this version are not applied.` : undefined };
}

const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const ABIL_NAME: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const SPELL_ABIL: Record<string, number> = { int: 1, wis: 2, cha: 3, str: 4, dex: 5, con: 6 };
const SKILLS = ["acrobatics", "animal handling", "arcana", "athletics", "deception", "history", "insight", "intimidation", "investigation",
  "medicine", "nature", "perception", "performance", "persuasion", "religion", "sleight of hand", "stealth", "survival"];
const skillId = (s: string) => `skillp_${s.toLowerCase().replace(/[^a-z]+/g, "_")}`;
const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// "{@item longsword|phb|longswords}" and friends -> plain words
const plain = (v: unknown): string => {
  if (typeof v === "string") return stripTags(v);
  if (v && typeof v === "object") {
    const o = v as Any;
    if (o.proficiency) return stripTags(String(o.proficiency));
    if (o.full) return stripTags(String(o.full));
    if (typeof o.choose === "object") return `choose ${o.choose.count ?? 1} from ${(o.choose.from ?? []).map(plain).join(", ")}`;
    if (o.any) return `any ${o.any}`;
    // { "thieves' tools": true }, { anyGamingSet: 1 }, { anyStandard: 2 }
    return Object.entries(o)
      .map(([k, x]) => {
        if (x === true) return stripTags(k.split("|")[0]);
        if (typeof x === "number" && /^any[A-Z]/.test(k)) {
          const what = k === "anyStandard" ? "standard language" : k.slice(3).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/Artisans/i, "artisan's").toLowerCase();
          return `any ${x} ${what}${x > 1 ? "s" : ""}`;
        }
        return "";
      })
      .filter(Boolean).join(", ");
  }
  return "";
};
const plainList = (a: unknown) => (Array.isArray(a) ? a.map(plain).filter(Boolean).join(", ") : "");
// [{ insight: true, religion: true }] -> fixed skills; [{ any: 3 }] / { choose } -> a note
function skillsOf(a: unknown): { fixed: string[]; note: string } {
  const fixed: string[] = [];
  const notes: string[] = [];
  for (const o of (Array.isArray(a) ? a : []) as Any[]) {
    for (const [k, v] of Object.entries(o)) {
      if (v === true && SKILLS.includes(k)) fixed.push(k);
      else if (k === "any") notes.push(`any ${v}`);
      else if (k === "choose") notes.push(`choose ${(v as Any).count ?? 1} from ${((v as Any).from ?? []).join(", ")}`);
    }
  }
  return { fixed, note: notes.join("; ") };
}
// A feature's text says when it comes back ("until you finish a Short or Long Rest"): one use that a rest gives back
// (the Short rest / Long rest buttons). Change the number of uses on the sheet when it's more than one.
function rechargeOf(text: string): "short" | "long" | "" {
  if (/short or long rest|short rest or a long rest|short rest/i.test(text) && /(finish|complete)/i.test(text)) return "short";
  if (/(finish|complete)[^.]{0,40}long rest/i.test(text)) return "long";
  return "";
}
const featureRow = (name: string, entries: unknown): Record<string, Val> => {
  const desc = clip(entriesText(entries), 4000);
  const recharge = rechargeOf(desc);
  return { name: clip(stripTags(name), 80), desc, ...(recharge ? { recharge, uses: 1, used: 0 } : {}) };
};

// ---------------------------------------------------------------- class (+ subclass)
// a subclass feature stored as a copy of another (e.g. the 2024 version of a 2014 one, at another level)
function resolveSubFeature(d: RefData, f: Any, depth = 0): Any {
  const c = f?._copy;
  if (!c || depth > 3) return f;
  const base = d.subclassFeatures.find((x) => x !== f && x.name === c.name && x.source === c.source && x.className === c.className
    && x.classSource === c.classSource && x.subclassShortName === c.subclassShortName && x.subclassSource === c.subclassSource && num(x.level) === num(c.level));
  if (!base) return f;
  const { _copy, ...own } = f;
  void _copy;
  return { ...resolveSubFeature(d, base, depth + 1), ...own };
}

// a plan whose first warning starts with this can't be applied (the browser shows it in red and greys out Apply)
export const NOT_ALLOWED = "Not allowed:";

export function subclassesOf(d: RefData, cls: Any): Any[] {
  return d.subclasses.filter((s) => s.className === cls.name && s.classSource === cls.source);
}
// Pact Magic (Warlock): number of slots and their level, from the class table ("Spell Slots" + "Slot Level"
// columns), or from the standard warlock table when the data has no such columns.
const cellNum = (c: unknown): number => {
  if (typeof c === "number") return c;
  if (c && typeof c === "object" && typeof (c as Any).value === "number") return (c as Any).value;
  const m = /\d+/.exec(stripTags(String(c ?? "")));
  return m ? Number(m[0]) : 0;
};
export function pactAt(cls: Any, level: number): { count: number; level: number } | null {
  const lv = Math.min(20, Math.max(1, Math.round(level)));
  for (const g of cls.classTableGroups ?? []) {
    const labels: string[] = (g.colLabels ?? []).map((l: unknown) => stripTags(String(l)).toLowerCase());
    const ci = labels.findIndex((l) => l.includes("spell slots"));
    const li = labels.findIndex((l) => l.includes("slot level"));
    const row = Array.isArray(g.rows) ? g.rows[lv - 1] : null;
    if (ci >= 0 && li >= 0 && Array.isArray(row)) {
      const count = cellNum(row[ci]), sl = cellNum(row[li]);
      if (count > 0 && sl >= 1 && sl <= 9) return { count, level: sl };
    }
  }
  if (cls.casterProgression !== "pact") return null;
  return { count: lv >= 17 ? 4 : lv >= 11 ? 3 : lv >= 2 ? 2 : 1, level: Math.min(5, Math.ceil(lv / 2)) };
}

// toLevel: the class level to set (1-20); left out = the level the sheet has now
export function planClass(d: RefData, rawCls: Any, rawSub: Any | null, slot: 1 | 2 | 3, values: Record<string, unknown>, eq?: EquipChoice, toLevel?: number,
  // class options picked in the class panel (invocations, metamagic, maneuvers...), by progression name
  opts?: { fd: FeatData | null; chosen: Record<string, string[]>; srdOnly: boolean }): ImportPlan {
  const { e: cls, note } = resolve(rawCls, d.classes);
  const subR = rawSub ? resolve(rawSub, d.subclasses) : null;
  const sub = subR?.e ?? null;
  const warnings: string[] = [note, subR?.note].filter(Boolean) as string[];
  if (!isSrd(cls) || (sub && !isSrd(sub))) {
    warnings.unshift(`Not SRD: "${cls.name}${sub ? ` / ${sub.name}` : ""}" is not all part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  }
  const sfx = slot === 1 ? "" : String(slot);
  const levelId = slot === 1 ? "level" : `level${slot}`;
  const before = Math.round(num(values[levelId], slot === 1 ? 1 : 0));
  let level = before;
  const set: [string, Val][] = [];
  if (slot > 1) set.push(["multiclass", true]);
  if (toLevel !== undefined) level = Math.max(1, Math.min(20, Math.round(toLevel)));
  else if (level < 1) level = 1;
  if (level !== before) set.push([levelId, level]);
  set.push([`className${sfx}`, clip(cls.name, 60)], [`subclass${sfx}`, sub ? clip(sub.name, 60) : ""]);
  // one class in one slot only: the same class can't also be class 2 or 3 (level that class up instead)
  const taken = ([1, 2, 3] as const).filter((s) => s !== slot)
    .find((s) => String(values[s === 1 ? "className" : `className${s}`] ?? "").trim().toLowerCase() === String(cls.name).toLowerCase());
  if (taken) {
    warnings.unshift(`${NOT_ALLOWED} ${cls.name} is already Class ${taken} on this sheet, so it can't be added as a different multiclass. Choose "As Class ${taken}" to level it up.`);
  }
  const hd = num(cls.hd?.faces);
  if ([6, 8, 10, 12].includes(hd)) set.push([`hitDie${sfx}`, hd]);
  const lines: [string, string][] = [["Class", `${cls.name} (${cls.source})${sub ? ` · ${sub.name}` : ""} · class ${slot} at level ${level}`]];
  lines.push(["Hit die", hd ? `d${hd}` : "?"]);

  // saving throws: only the first class gives them
  if (slot === 1 && Array.isArray(cls.proficiency)) {
    for (const a of cls.proficiency) if (ABIL.includes(a)) set.push([`savep_${a}`, true]);
    lines.push(["Saving throws", cls.proficiency.map((a: string) => ABIL_NAME[a] ?? a).join(", ")]);
  }
  // spellcasting
  const ab = typeof cls.spellcastingAbility === "string" ? cls.spellcastingAbility : "";
  if (SPELL_ABIL[ab] && (slot === 1 || !num(values.spellAbility))) {
    set.push(["spellAbility", SPELL_ABIL[ab]]);
    lines.push(["Spellcasting", `${ABIL_NAME[ab]} (${cls.casterProgression ?? "caster"})`]);
  }
  const multi = values.multiclass === true || slot > 1;
  const table = (cls.classTableGroups ?? []).find((g: Any) => Array.isArray(g.rowsSpellProgression));
  if (table && !multi) {
    const row: number[] = table.rowsSpellProgression[Math.min(19, Math.max(0, level - 1))] ?? [];
    row.forEach((n, i) => set.push([`slots${i + 1}_max`, Math.min(9, num(n))]));
    lines.push(["Spell slots", row.map((n, i) => (n ? `L${i + 1}: ${n}` : "")).filter(Boolean).join(", ") || "none yet"]);
  } else if (table && multi) warnings.push("Multiclass spell slots are not set automatically: set them on the Spells tab (SRD multiclass table).");
  else if (ab) {
    const pact = pactAt(cls, level);
    if (pact) {
      // Pact Magic has its own slots (Spells tab, "Pact Magic"), also for a multiclass character
      set.push(["pact_slots_max", Math.min(4, pact.count)], ["pact_level", Math.min(5, pact.level)]);
      if (!multi) for (let i = 1; i <= 9; i++) if (num(values[`slots${i}_max`])) set.push([`slots${i}_max`, 0]); // a Warlock alone has no other slots
      if (num(values.pact_slots_used) > pact.count) set.push(["pact_slots_used", pact.count]);
      lines.push(["Pact slots", `${pact.count} × level ${pact.level} (come back on a short rest)`]);
    } else warnings.push("This class's spell slots are not in a standard table: set them on the Spells tab.");
  }

  // proficiencies text
  const prof = slot === 1 ? cls.startingProficiencies ?? {} : cls.multiclassing?.proficienciesGained ?? {};
  const skills = skillsOf(prof.skills);
  const profParts = [
    prof.armor && `Armor: ${plainList(prof.armor)}`,
    prof.weapons && `Weapons: ${plainList(prof.weapons)}`,
    prof.tools && `Tools: ${plainList(prof.tools)}`,
    skills.note && `Skills: ${skills.note}`,
  ].filter(Boolean);
  if (profParts.length) {
    const prev = String(values.profs ?? "").trim();
    set.push(["profs", clip([prev, `${cls.name}: ${profParts.join("; ")}`].filter(Boolean).join("\n"), 4000)]);
    lines.push(["Proficiencies", profParts.join("; ")]);
  }
  if (skills.note) warnings.push(`Skills to choose yourself (Setup / Character tab): ${skills.note}.`);
  if (slot > 1 && cls.multiclassing?.requirements) {
    warnings.push(`Multiclass needs: ${Object.entries(cls.multiclassing.requirements).map(([a, v]) => `${a.toUpperCase()} ${v}`).join(", ")}.`);
  }

  // features up to this class's level
  // the class's own features (not optional ones from other books, not the "Subclass feature" place holders)
  const holders = new Set(
    (cls.classFeatures ?? []).filter((x: unknown) => x && typeof x === "object" && (x as Any).gainSubclassFeature)
      .map((x: Any) => String(x.classFeature).split("|")[0]),
  );
  // a re-skinned class (e.g. Shaman = Barbarian) has no features of its own: use the class it copies
  const own = d.classFeatures.some((f) => f.className === cls.name && f.classSource === cls.source);
  const fc = own ? { name: cls.name, source: cls.source } : { name: rawCls._copy?.name ?? cls.name, source: rawCls._copy?.source ?? cls.source };
  const feats = d.classFeatures
    .filter((f) => f.className === fc.name && f.classSource === fc.source && f.source === fc.source && !holders.has(f.name) && num(f.level) <= level)
    .sort((a, b) => num(a.level) - num(b.level));
  const seen = new Set<string>();
  const rows: Record<string, Val>[] = [];
  for (const f of feats) {
    const key = `${f.name}|${f.level}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(featureRow(`${f.name} (${cls.name} ${f.level})`, f.entries));
  }
  if (sub) {
    const src = rawSub!._copy ?? rawSub!;
    const short = src.shortName ?? sub.shortName;
    const subSource = src.source ?? sub.source;
    const className = src.className ?? fc.name; // a re-skinned class's subclass copies the original's
    const classSources = new Set([src.classSource, rawSub!.classSource, sub.classSource].filter(Boolean));
    const mine = (f: Any) => f.classSource === rawSub!.classSource;
    const all = d.subclassFeatures.filter((f) => f.className === className && f.subclassShortName === short
      && f.subclassSource === subSource && classSources.has(f.classSource));
    // one feature per name: the version made for this class's book wins (a 2024 class re-uses 2014 subclass
    // features, some of them at another level, e.g. The Archfey at level 3 instead of 1)
    const byName = new Map<string, Any>();
    for (const f of [...all].sort((a, b) => Number(mine(b)) - Number(mine(a)))) if (!byName.has(f.name)) byName.set(f.name, f);
    // nothing of a subclass comes before the subclass itself (its first level for this class)
    const ownLevels = all.filter(mine).map((f) => num(f.level));
    const start = ownLevels.length ? Math.min(...ownLevels) : Math.min(...all.map((f) => num(f.level)), 99);
    const sf = [...byName.values()]
      .map((f) => ({ f, lv: Math.max(num(f.level), start) }))
      .filter((x) => x.lv <= level)
      .sort((a, b) => a.lv - b.lv);
    for (const { f: f0, lv } of sf) {
      const f = f0._copy ? resolveSubFeature(d, f0) : f0;
      rows.push(featureRow(`${f.name} (${sub.shortName ?? sub.name} ${lv})`, f.entries));
    }
  }
  // features the sheet already has (same name) are not added again, so raising the level adds only the new ones
  const have = new Set(
    (Array.isArray(values.features) ? (values.features as Any[]) : []).map((r) => String(r?.name ?? "").trim().toLowerCase()),
  );
  const fresh = rows.filter((r) => !have.has(String(r.name).trim().toLowerCase()));
  const skipped = rows.length - fresh.length;
  rows.length = 0;
  rows.push(...fresh);
  if (level !== before) lines.splice(1, 0, ["Level", `${before || "none"} → ${level}`]);
  lines.push(["Features", rows.length ? `${rows.length} new up to level ${level}: ${rows.map((r) => String(r.name).replace(/ \(.*\)$/, "")).join(", ")}` : "nothing new"]);
  if (skipped) lines.push(["Already on the sheet", `${skipped} feature${skipped === 1 ? "" : "s"} (not added again)`]);
  // class options: invocations, metamagic, maneuvers, fighting styles... the ones picked in the panel
  const opt = optionRows(optionProgressions(opts?.fd ?? null, cls, sub, level, values, opts?.srdOnly ?? false), opts?.chosen ?? {});
  rows.push(...opt.rows);
  lines.push(...opt.lines);
  warnings.push(...opt.warnings);
  // feats a level gives (2024: Fighting Style, Epic Boon...): picked in the Feats & options tab
  const sameClass = String(values[`className${sfx}`] ?? "").trim().toLowerCase() === String(cls.name).toLowerCase();
  for (const fp of (cls.featProgression ?? []) as Any[]) {
    const at = (lv: number) => (Array.isArray(fp.progression) ? num(fp.progression[lv - 1]) : Object.entries(fp.progression ?? {}).reduce((m, [k, v]) => (Number(k) <= lv ? Math.max(m, num(v)) : m), 0));
    const more = at(level) - (sameClass ? at(Math.max(1, before)) : 0);
    if (more > 0) warnings.push(`${fp.name}: choose ${more} feat${more === 1 ? "" : "s"} in the "Feats & options" tab.`);
  }
  // the same class at the same level again adds nothing: refused (a new subclass or class options still go)
  const sheetSub = String(values[`subclass${sfx}`] ?? "").trim().toLowerCase();
  const newSub = !!sub && sheetSub !== String(sub.name).toLowerCase();
  if (sameClass && level === before && !newSub && !rows.length) {
    warnings.unshift(`${NOT_ALLOWED} ${cls.name} is already level ${before} on this sheet. Choose a higher level to level up (or pick a subclass / class options to add).`);
  } else if (sameClass && level < before) {
    warnings.push(`Lowering the level (${before} → ${level}) doesn't remove features already on the sheet: delete them by hand.`);
  }
  warnings.push("Features are added to the Class & other features list (the ones already there stay). HP comes from the hit die on the sheet.");
  const items = slot === 1 ? addEquipment(cls, eq, values, set, lines, warnings) : [];
  if (slot > 1 && equipmentOf(cls).length) lines.push(["Starting equipment", "none (an extra class gives no starting equipment)"]);
  const lists: Record<string, Record<string, Val>[]> = {};
  if (rows.length) lists.features = rows;
  if (items.length) lists.items = items;
  return { kind: "statgen", title: `5e.tools class: ${cls.name}`, lines, warnings, set, lists };
}

// ---------------------------------------------------------------- race / species (+ subrace)
export function subracesOf(d: RefData, race: Any): Any[] {
  return d.subraces.filter((s) => s.raceName === race.name && s.raceSource === race.source);
}
const SKIP_TRAITS = /^(age|alignment|size|languages?|speed|creature type)$/i;
export function planRace(d: RefData, rawRace: Any, rawSub: Any | null, values: Record<string, unknown>): ImportPlan {
  const { e: race, note } = resolve(rawRace, d.races);
  const sub = rawSub ?? null;
  const warnings: string[] = note ? [note] : [];
  if (!isSrd(race)) warnings.unshift(`Not SRD: "${race.name}" (${race.source}) is not part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  const name = sub ? `${race.name} (${sub.name})` : race.name;
  const set: [string, Val][] = [["ancestry", clip(name, 60)]];
  const lines: [string, string][] = [["Race / species", `${name} (${race.source})`]];
  const speed = typeof race.speed === "number" ? race.speed : num(race.speed?.walk, 30);
  set.push(["speed", speed]);
  lines.push(["Speed", `${speed} ft`]);
  // fixed ability bonuses (old races) are added to the bonus boxes
  const bonus: Record<string, number> = {};
  for (const src of [race, sub]) {
    for (const o of (src?.ability ?? []) as Any[]) {
      for (const [k, v] of Object.entries(o)) if (ABIL.includes(k) && typeof v === "number") bonus[k] = (bonus[k] ?? 0) + v;
      if (o.choose) warnings.push("This race lets you choose ability bonuses: add them in the bonus boxes yourself.");
    }
  }
  const bl = Object.entries(bonus);
  for (const [k, v] of bl) set.push([`${k}_bonus`, Math.max(-10, Math.min(20, num(values[`${k}_bonus`]) + v))]);
  if (bl.length) {
    lines.push(["Ability bonuses", bl.map(([k, v]) => `${k.toUpperCase()} ${v >= 0 ? "+" : ""}${v}`).join(", ")]);
    warnings.push("Ability bonuses are ADDED to what the bonus boxes hold now; apply a race only once.");
  }
  const sk = skillsOf([...(race.skillProficiencies ?? []), ...(sub?.skillProficiencies ?? [])]);
  for (const s of sk.fixed) if (!num(values[skillId(s)])) set.push([skillId(s), 1]);
  const dv = Math.max(num(race.darkvision), num(sub?.darkvision));
  const profParts = [
    dv && `Darkvision ${dv} ft.`,
    (race.languageProficiencies || sub?.languageProficiencies) && `Languages: ${plainList([...(race.languageProficiencies ?? []), ...(sub?.languageProficiencies ?? [])])}`,
    sk.fixed.length && `Skills: ${sk.fixed.map(title).join(", ")}`,
    sk.note && `Skills: ${sk.note}`,
    (race.resist || sub?.resist) && `Resistances: ${plainList([...(race.resist ?? []), ...(sub?.resist ?? [])])}`,
    (race.weaponProficiencies || sub?.weaponProficiencies) && `Weapons: ${plainList([...(race.weaponProficiencies ?? []), ...(sub?.weaponProficiencies ?? [])])}`,
  ].filter(Boolean);
  if (profParts.length) {
    const prev = String(values.profs ?? "").trim();
    set.push(["profs", clip([prev, `${name}: ${profParts.join("; ")}`].filter(Boolean).join("\n"), 4000)]);
    lines.push(["Senses & proficiencies", profParts.join("; ")]);
  }
  const rows: Record<string, Val>[] = [];
  for (const src of [race, sub]) {
    for (const t of (src?.entries ?? []) as Any[]) {
      if (t && typeof t === "object" && t.name && !SKIP_TRAITS.test(String(t.name))) rows.push(featureRow(String(t.name), t.entries ?? t.items));
    }
  }
  lines.push(["Traits", rows.map((r) => r.name).join(", ") || "none"]);
  return { kind: "statgen", title: `5e.tools race: ${name}`, lines, warnings, set, lists: rows.length ? { traits: rows } : {} };
}

// ---------------------------------------------------------------- background
export function planBackground(d: RefData, rawBg: Any, values: Record<string, unknown>, eq?: EquipChoice): ImportPlan {
  const { e: bg, note } = resolve(rawBg, d.backgrounds);
  const warnings: string[] = note ? [note] : [];
  if (!isSrd(bg)) warnings.unshift(`Not SRD: "${bg.name}" (${bg.source}) is not part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  const set: [string, Val][] = [["background", clip(bg.name, 60)]];
  const lines: [string, string][] = [["Background", `${bg.name} (${bg.source})`]];
  const sk = skillsOf(bg.skillProficiencies);
  for (const s of sk.fixed) if (!num(values[skillId(s)])) set.push([skillId(s), 1]);
  if (sk.fixed.length) lines.push(["Skills", sk.fixed.map(title).join(", ")]);
  if (sk.note) warnings.push(`Skills to choose yourself: ${sk.note}.`);
  const profParts = [
    bg.toolProficiencies && `Tools: ${plainList(bg.toolProficiencies)}`,
    bg.languageProficiencies && `Languages: ${plainList(bg.languageProficiencies)}`,
  ].filter(Boolean);
  if (profParts.length) {
    const prev = String(values.profs ?? "").trim();
    set.push(["profs", clip([prev, `${bg.name}: ${profParts.join("; ")}`].filter(Boolean).join("\n"), 4000)]);
    lines.push(["Proficiencies", profParts.join("; ")]);
  }
  const rows: Record<string, Val>[] = [];
  for (const f of (bg.feats ?? []) as Any[]) {
    for (const [k, v] of Object.entries(f)) {
      if (v !== true) continue;
      const [nm, rest] = k.split("|")[0].split(";").map((x) => x.trim());
      rows.push({ name: clip(`Feat: ${title(nm)}${rest ? ` (${title(rest)})` : ""}`, 80), desc: `From the ${bg.name} background.` });
    }
  }
  for (const t of (bg.entries ?? []) as Any[]) {
    if (t && typeof t === "object" && typeof t.name === "string" && /^feature:/i.test(t.name)) rows.push(featureRow(t.name.replace(/^feature:\s*/i, ""), t.entries));
  }
  if (Array.isArray(bg.ability)) warnings.push("This background gives ability score increases of your choice: add them in the bonus boxes yourself.");
  lines.push(["Feats & features", rows.map((r) => r.name).join(", ") || "none"]);
  const items = addEquipment(bg, eq, values, set, lines, warnings);
  const lists: Record<string, Record<string, Val>[]> = {};
  if (rows.length) lists.features = rows;
  if (items.length) lists.items = items;
  return { kind: "statgen", title: `5e.tools background: ${bg.name}`, lines, warnings, set, lists };
}

export const describe = (e: Any) => clip(entriesText(e?.entries ?? "").replace(/\n/g, " "), 300);
