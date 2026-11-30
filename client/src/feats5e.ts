// Feats, class options (invocations, metamagic, maneuvers, fighting styles...) and monster traits
// from the self-hosted 5e.tools data (feats.json, optionalfeatures.json, monsterfeatures.json).
//  - planFeat / planOption / planMonsterTrait: add one to a sheet from the Library's "Feats & options" tab
//  - optionProgressions: what a class (and subclass) lets you choose at a level ("Eldritch Invocations: 3"),
//    used by the class panel to offer the choices
import { entriesText, isSrd, stripTags, type ImportPlan, type Val } from "./importDnd5e";

type Any = Record<string, any>;
export type FeatData = { feats: Any[]; optionalFeatures: Any[]; monsterFeatures: Any[] };

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const SKILLS = ["acrobatics", "animal handling", "arcana", "athletics", "deception", "history", "insight", "intimidation", "investigation",
  "medicine", "nature", "perception", "performance", "persuasion", "religion", "sleight of hand", "stealth", "survival"];
const skillId = (s: string) => `skillp_${s.toLowerCase().replace(/[^a-z]+/g, "_")}`;
export const NOT_ALLOWED = "Not allowed:"; // same text as reference5e.ts: such a plan can't be applied

// what a feature type is called on the sheet ("Eldritch Invocations: Agonizing Blast")
export const OPTION_TYPES: Record<string, string> = {
  EI: "Eldritch Invocations", MM: "Metamagic", "MV:B": "Maneuvers", PB: "Pact Boon", AS: "Arcane Shots", ED: "Elemental Disciplines",
  RN: "Runes", AI: "Artificer Infusions", RP: "Renown Perks", "FS:F": "Fighting Style", "FS:P": "Fighting Style", "FS:R": "Fighting Style",
  "FS:B": "Fighting Style",
};
export const optionType = (o: Any) => OPTION_TYPES[(o?.featureType ?? [])[0]] ?? "Class option";
export const FEAT_CATEGORIES: Record<string, string> = {
  G: "General", O: "Origin", FS: "Fighting Style", "FS:P": "Fighting Style", "FS:R": "Fighting Style", EB: "Epic Boon", D: "Dragonmark", DG: "Dragonmark (greater)",
};
export const featCategory = (f: Any) => FEAT_CATEGORIES[f?.category] ?? "Feat";

let cache: Promise<FeatData> | null = null;
async function getJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url);
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    return await r.json();
  } catch {
    return null;
  }
}
export function loadFeats(): Promise<FeatData> {
  cache ??= (async () => {
    const [f, o, m] = await Promise.all([getJson("/data/feats.json"), getJson("/data/optionalfeatures.json"), getJson("/data/monsterfeatures.json")]);
    return {
      feats: (f?.feat ?? []).filter((x: Any) => x?.name),
      optionalFeatures: (o?.optionalfeature ?? []).filter((x: Any) => x?.name && Array.isArray(x.featureType)),
      monsterFeatures: (m?.monsterfeatures ?? []).filter((x: Any) => x?.name),
    };
  })();
  return cache;
}

// ---------------------------------------------------------------- the sheet
const featureNames = (values: Record<string, unknown>, list = "features") =>
  new Set((Array.isArray(values[list]) ? (values[list] as Any[]) : []).map((r) => String(r?.name ?? "").trim().toLowerCase()));
export const totalLevel = (v: Record<string, unknown>) => num(Number(v.level), 1) + num(Number(v.level2)) + num(Number(v.level3));
const classLevel = (v: Record<string, unknown>, name: string) => {
  for (const s of [1, 2, 3]) {
    const sfx = s === 1 ? "" : String(s);
    if (String(v[`className${sfx}`] ?? "").trim().toLowerCase() === name.toLowerCase()) return num(Number(v[s === 1 ? "level" : `level${s}`]));
  }
  return 0;
};

// "Level 4+", "STR 13+", "Pact of the Tome"... and whether the sheet meets the parts we can check
function prereqOf(p: Any[] | undefined, values: Record<string, unknown>, classCtx?: { name: string; level: number }) {
  if (!Array.isArray(p) || !p.length) return { text: "", met: true };
  const texts: string[] = [];
  let anyMet = false;
  for (const o of p) {
    const parts: string[] = [];
    let met = true;
    if (o.level !== undefined) {
      if (typeof o.level === "number") {
        parts.push(`level ${o.level}+`);
        if (totalLevel(values) < o.level) met = false;
      } else {
        const cn = o.level.class?.name;
        parts.push(`${cn ?? ""} level ${o.level.level}+`.trim());
        const have = cn ? (classCtx && classCtx.name.toLowerCase() === String(cn).toLowerCase() ? classCtx.level : classLevel(values, cn)) : totalLevel(values);
        if (have < num(o.level.level)) met = false;
        if (o.level.subclass?.name) parts.push(`(${o.level.subclass.name})`);
      }
    }
    for (const a of (o.ability ?? []) as Any[]) {
      for (const [k, v] of Object.entries(a)) {
        if (!ABIL.includes(k)) continue;
        parts.push(`${k.toUpperCase()} ${v}+`);
        if (num(Number(values[k] ?? 10)) + num(Number(values[`${k}_bonus`])) < num(v)) met = false; // score field + bonus box
      }
    }
    if (o.pact) {
      parts.push(`Pact of the ${o.pact}`);
      const names = featureNames(values);
      if (![...names].some((n) => n.includes(`pact of the ${String(o.pact).toLowerCase()}`))) met = false;
    }
    for (const of of (o.optionalfeature ?? []) as string[]) {
      const nm = stripTags(String(of).split("|")[0]);
      parts.push(nm.replace(/\b[a-z]/g, (c) => c.toUpperCase()));
      if (![...featureNames(values)].some((n) => n.endsWith(`: ${nm.toLowerCase()}`))) met = false;
    }
    for (const s of (o.spell ?? []) as unknown[]) parts.push(typeof s === "string" ? stripTags(s.split("#")[0].split("|")[0]) : stripTags(String((s as Any)?.entrySummary ?? (s as Any)?.entry ?? "a spell")));
    for (const it of (o.item ?? []) as string[]) parts.push(stripTags(it));
    if (o.otherSummary) parts.push(stripTags(String(o.otherSummary.entrySummary ?? o.otherSummary.entry ?? "")));
    if (o.spellcasting || o.spellcasting2020) parts.push("can cast spells");
    if (o.feat) parts.push(...(o.feat as string[]).map((x) => stripTags(x.split("|")[0])));
    if (o.race) parts.push((o.race as Any[]).map((r) => r.name).join(" or "));
    if (o.background) parts.push((o.background as Any[]).map((r) => r.name).join(" or "));
    texts.push(parts.filter(Boolean).join(", "));
    if (met) anyMet = true;
  }
  return { text: texts.filter(Boolean).join("; or "), met: anyMet };
}

// ---------------------------------------------------------------- feats
export function planFeat(f: Any, values: Record<string, unknown>): ImportPlan {
  const warnings: string[] = [];
  const set: [string, Val][] = [];
  const lines: [string, string][] = [["Feat", `${f.name} (${f.source}) · ${featCategory(f)}`]];
  const name = clip(`Feat: ${f.name}`, 80);
  const repeat = f.repeatable === true;
  if (featureNames(values).has(name.toLowerCase()) && !repeat) {
    warnings.push(`${NOT_ALLOWED} the sheet already has the ${f.name} feat (it can be taken only once).`);
  }
  if (!isSrd(f)) warnings.push(`Not SRD: "${f.name}" (${f.source}) is not part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  const pre = prereqOf(f.prerequisite, values);
  if (pre.text) {
    lines.push(["Prerequisite", pre.text]);
    if (!pre.met) warnings.push(`This sheet doesn't seem to meet the prerequisite (${pre.text}). Check with your GM.`);
  }
  // fixed ability increases go into the bonus boxes; "choose" ones are left to the player
  const bonus: Record<string, number> = {};
  for (const a of (f.ability ?? []) as Any[]) {
    for (const [k, v] of Object.entries(a)) if (ABIL.includes(k) && typeof v === "number") bonus[k] = (bonus[k] ?? 0) + v;
    if (a.choose) {
      const c = a.choose;
      warnings.push(`Ability increase of your choice (${(c.from ?? ABIL).map((x: string) => x.toUpperCase()).join(", ")}${c.amount ? `, +${c.amount}` : ""}${c.count ? `, ${c.count} of them` : ""}): add it in the bonus boxes yourself.`);
      break; // the alternatives (e.g. +2 one / +1 two) are one choice
    }
  }
  for (const [k, v] of Object.entries(bonus)) set.push([`${k}_bonus`, Math.max(-10, Math.min(20, num(Number(values[`${k}_bonus`])) + v))]);
  if (Object.keys(bonus).length) lines.push(["Ability bonuses", Object.entries(bonus).map(([k, v]) => `${k.toUpperCase()} +${v}`).join(", ")]);
  const skills: string[] = [];
  for (const o of (f.skillProficiencies ?? []) as Any[]) {
    for (const [k, v] of Object.entries(o)) {
      if (v === true && SKILLS.includes(k)) { skills.push(k); if (!num(Number(values[skillId(k)]))) set.push([skillId(k), 1]); }
      else if (k === "any" || k === "choose") warnings.push("Skills to choose yourself (Setup / Character tab).");
    }
  }
  if (skills.length) lines.push(["Skills", skills.join(", ")]);
  if (f.additionalSpells) warnings.push("Spells from this feat: add them on the Spells tab.");
  lines.push(["Adds", `${name} to Class & other features`]);
  return {
    kind: "statgen", title: `5e.tools feat: ${f.name}`, lines, warnings, set,
    lists: { features: [{ name, desc: clip(entriesText(f.entries), 4000) }] },
  };
}

// ---------------------------------------------------------------- class options (invocations, metamagic...)
export function planOption(o: Any, values: Record<string, unknown>): ImportPlan {
  const warnings: string[] = [];
  const type = optionType(o);
  const name = clip(`${type}: ${o.name}`, 80);
  if (featureNames(values).has(name.toLowerCase())) warnings.push(`${NOT_ALLOWED} the sheet already has ${name}.`);
  if (!isSrd(o)) warnings.push(`Not SRD: "${o.name}" (${o.source}) is not part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  const lines: [string, string][] = [["Option", `${o.name} (${o.source}) · ${type}`]];
  const pre = prereqOf(o.prerequisite, values);
  if (pre.text) {
    lines.push(["Prerequisite", pre.text]);
    if (!pre.met) warnings.push(`This sheet doesn't seem to meet the prerequisite (${pre.text}). Check with your GM.`);
  }
  if (o.consumes?.name) lines.push(["Uses", `${o.consumes.amount ?? 1} ${o.consumes.name}`]);
  warnings.push("Class options are best chosen in the class panel (Classes), which counts how many your level allows.");
  return { kind: "statgen", title: `5e.tools option: ${o.name}`, lines, warnings, set: [], lists: { features: [{ name, desc: clip(entriesText(o.entries), 4000) }] } };
}

// ---------------------------------------------------------------- monster traits (NPC / monster sheets)
export function planMonsterTrait(m: Any, values: Record<string, unknown>): ImportPlan {
  const warnings: string[] = [];
  const name = clip(String(m.name), 80);
  if (featureNames(values, "traits").has(name.toLowerCase())) warnings.push(`${NOT_ALLOWED} the sheet already has the ${name} trait.`);
  const effect = stripTags(String(m.effect ?? ""));
  const lines: [string, string][] = [["Trait", name], ["Effect", effect]];
  if (m.example) lines.push(["For example", String(m.example)]);
  if (m.hasNumberParam) warnings.push("Fill in the number in the trait's text (damage, uses or hit points) on the sheet.");
  return {
    kind: "statgen", title: `Monster trait: ${name}`, lines, warnings, set: [],
    lists: { traits: [{ name, desc: clip(`${effect}${m.example ? ` (as the ${m.example})` : ""}`, 4000) }] },
  };
}

// ---------------------------------------------------------------- what a class lets you choose at a level
export type OptProg = { name: string; total: number; have: number; need: number; options: Any[]; notes: Record<string, string> };

// a progression's number at a level: a list (one per level) or { level: number } (the last one reached)
const countAt = (p: unknown, level: number): number => {
  if (Array.isArray(p)) return num(p[Math.min(19, Math.max(0, level - 1))]);
  if (p && typeof p === "object") {
    let best = 0, at = 0;
    for (const [k, v] of Object.entries(p)) if (Number(k) <= level && Number(k) >= at) { at = Number(k); best = num(v); }
    return best;
  }
  return 0;
};
// the 2024 class gets the 2024 options (and the ones never reprinted); a 2014 class the 2014 ones
const reprintedTo2024 = (o: Any) => (o.reprintedAs ?? []).some((r: unknown) => /\|XPHB$/i.test(typeof r === "string" ? r : String((r as Any)?.uid ?? "")));
export function optionProgressions(
  fd: FeatData | null, cls: Any, sub: Any | null, level: number, values: Record<string, unknown>, srdOnly: boolean,
): OptProg[] {
  if (!fd) return [];
  const is2024 = cls.source === "XPHB" || cls.edition === "one";
  const byName = new Map<string, { types: Set<string>; total: number }>();
  for (const src of [cls, sub]) {
    for (const p of (src?.optionalfeatureProgression ?? []) as Any[]) {
      const e = byName.get(p.name) ?? { types: new Set<string>(), total: 0 };
      for (const t of p.featureType ?? []) e.types.add(t);
      e.total += countAt(p.progression, level); // a subclass can add more (Champion: a second Fighting Style)
      byName.set(p.name, e);
    }
  }
  const have = featureNames(values);
  const out: OptProg[] = [];
  for (const [name, e] of byName) {
    if (e.total <= 0) continue;
    const prefix = `${name}: `.toLowerCase();
    const haveN = [...have].filter((n) => n.startsWith(prefix)).length;
    const notes: Record<string, string> = {};
    const options = fd.optionalFeatures
      .filter((o) => (o.featureType as string[]).some((t) => e.types.has(t)))
      .filter((o) => (is2024 ? !reprintedTo2024(o) && o.source !== "PHB" : o.source !== "XPHB"))
      .filter((o) => !srdOnly || isSrd(o))
      .filter((o) => !have.has(`${name}: ${o.name}`.toLowerCase()))
      .filter((o) => {
        const pre = prereqOf(o.prerequisite, values, { name: cls.name, level });
        // level prerequisites we can check hide the option; the others are shown as a note
        const lv = (o.prerequisite ?? []).every((p: Any) => !p.level || level >= (typeof p.level === "number" ? p.level : num(p.level.level)));
        if (pre.text) notes[`${o.name}|${o.source}`] = pre.text;
        return lv;
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    out.push({ name, total: e.total, have: haveN, need: Math.max(0, e.total - haveN), options, notes });
  }
  return out;
}

// rows for the options picked in the class panel (keys "name|source")
export function optionRows(progs: OptProg[], chosen: Record<string, string[]>): { rows: Record<string, Val>[]; lines: [string, string][]; warnings: string[] } {
  const rows: Record<string, Val>[] = [];
  const lines: [string, string][] = [];
  const warnings: string[] = [];
  for (const p of progs) {
    const keys = (chosen[p.name] ?? []).slice(0, p.need);
    const picked = keys.map((k) => p.options.find((o) => `${o.name}|${o.source}` === k)).filter(Boolean) as Any[];
    for (const o of picked) rows.push({ name: clip(`${p.name}: ${o.name}`, 80), desc: clip(entriesText(o.entries), 4000) });
    lines.push([p.name, `${p.total} at this level (${p.have} on the sheet)${picked.length ? `: + ${picked.map((o) => o.name).join(", ")}` : ""}`]);
    if (p.need > picked.length) warnings.push(`${p.name}: choose ${p.need - picked.length} more below (or later with Level up).`);
  }
  return { rows, lines, warnings };
}
