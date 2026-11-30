// Bring a D&D 5e character made elsewhere into a sheet. Two sources:
//   - 5e.tools Stat Generator: the ".json" file it saves (ability scores, with the race / background bonuses split out)
//   - fastcharacter.com results page: saved from the browser as a single file (".mhtml"; ".html" works too)
//   - 5e.tools Bestiary: a monster's "Download Source Data" (.json) -> a monster / NPC sheet
// Both turn the file into an ImportPlan: a list of field values to set and rows to add to lists.
// The sheet window shows the plan first; nothing is changed until the person presses Apply.
// Plain string work only (no DOM), so the same code runs in the browser and in tests.

export type Val = string | number | boolean;
export type ImportPlan = {
  kind: "statgen" | "fastcharacter" | "bestiary";
  title: string;
  lines: [string, string][]; // what the preview shows
  warnings: string[]; // things the file does not say, or that were guessed
  set: [string, Val][]; // field values, in the order they must be set
  lists: Record<string, Record<string, Val>[]>; // rows to add: list id -> rows
};

const ABIL = ["str", "dex", "con", "int", "wis", "cha"] as const;
const ABIL_NAME: Record<string, string> = {
  str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma",
};
const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
const SKILL_ID = (label: string) => label.trim().toLowerCase().replace(/[^a-z]+/g, "_");
const clampN = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const mod = (score: number) => Math.floor((score - 10) / 2);
const pbOf = (level: number) => 2 + Math.floor((Math.max(1, level) - 1) / 4);

// ---------------------------------------------------------------- 5e.tools Stat Generator
// "human_xphb" -> "Human"; "bejeweled%20conclave%20spy_au" -> "Bejeweled Conclave Spy" (the part after the last _ is the book)
function nameFromHash(h: unknown): string {
  if (typeof h !== "string" || !h) return "";
  let s = h;
  try { s = decodeURIComponent(h); } catch { /* keep as is */ }
  const i = s.lastIndexOf("_");
  return title((i > 0 ? s.slice(0, i) : s).replace(/[_+]+/g, " ").trim()).slice(0, 60);
}

export function parseStatgen(text: string): ImportPlan {
  let root: any;
  try { root = JSON.parse(text); } catch { throw new Error("That is not a JSON file."); }
  if (!root || root.fileType !== "statgen" || typeof root.state !== "object" || root.state === null) {
    throw new Error("That file is not from the 5e.tools Stat Generator (it should say fileType: statgen).");
  }
  const st = root.state as Record<string, unknown>;
  const warnings: string[] = [];
  const final: Record<string, number> = {};
  for (const a of ABIL) {
    const v = num(st[`common_export_${a}`]);
    if (v === null) throw new Error(`The file has no final score for ${ABIL_NAME[a]}.`);
    final[a] = Math.round(v);
  }
  // Everything the generator added on top of the chosen scores: race / background choices, and the person's own +/- boxes
  const bonus: Record<string, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  const sources: string[] = [];
  for (const key of ["common_raceChoiceMetasFrom", "common_raceChoiceMetasWeighted", "common_backgroundChoiceMetasFrom", "common_backgroundChoiceMetasWeighted"]) {
    const list = st[key];
    if (!Array.isArray(list)) continue;
    for (const m of list as { ability?: unknown; amount?: unknown }[]) {
      const a = typeof m?.ability === "string" ? m.ability.toLowerCase() : "";
      const n = num(m?.amount);
      if (a in bonus && n !== null) {
        bonus[a] += n;
        sources.push(`${a.toUpperCase()} ${n >= 0 ? "+" : ""}${n} (${key.includes("race") ? "race" : "background"})`);
      }
    }
  }
  for (const a of ABIL) {
    const u = num(st[`common_${a}_user`]);
    if (u) { bonus[a] += u; sources.push(`${a.toUpperCase()} ${u >= 0 ? "+" : ""}${u} (your own)`); }
  }
  const base: Record<string, number> = {};
  for (const a of ABIL) base[a] = clampN(final[a] - bonus[a], 1, 30);

  // Which method made the base scores (only for the preview; the numbers above already add up)
  const same = (get: (a: string) => number | null) => ABIL.every((a) => get(a) === base[a]);
  const rolls = Array.isArray(st.rolled_rolls) ? (st.rolled_rolls as unknown[]) : [];
  const rollAt = (ix: unknown): number | null => {
    if (typeof ix !== "number") return null;
    const r: any = rolls[ix];
    return num(r) ?? num(r?.total) ?? num(r?.value) ?? null;
  };
  let method = "Scores";
  if (same((a) => { const ix = st[`array_${a}_abilSelectedScoreIx`]; return typeof ix === "number" ? STANDARD_ARRAY[ix] ?? null : null; })) method = "Standard array";
  else if (same((a) => num(st[`pb_${a}`]))) method = "Point buy";
  else if (same((a) => rollAt(st[`rolled_${a}_abilSelectedRollIx`]))) method = "Rolled";
  else if (same((a) => num(st[`manual_${a}_abilValue`]))) method = "Manual";
  else warnings.push("The base scores could not be matched to one method, so they are the final scores minus the bonuses.");

  const ancestry = nameFromHash(st._pb_raceHash);
  const background = nameFromHash(st._pb_backgroundHash);
  if (ancestry && ancestry.length > 0 && !/^\s*$/.test(ancestry)) warnings.push("Race bonuses that the race itself gives (not chosen in the generator) are not in the file: add them in the bonus box if your race has them.");

  const set: [string, Val][] = [];
  const lines: [string, string][] = [["Method", method]];
  for (const a of ABIL) {
    set.push([a, base[a]], [`${a}_bonus`, clampN(bonus[a], -10, 20)]);
    lines.push([ABIL_NAME[a], `${base[a]}${bonus[a] ? ` ${bonus[a] > 0 ? "+" : "-"} ${Math.abs(bonus[a])}` : ""} = ${final[a]}  (${mod(final[a]) >= 0 ? "+" : ""}${mod(final[a])})`]);
  }
  if (sources.length) lines.push(["Bonuses", sources.join(", ")]);
  if (ancestry) { set.push(["ancestry", ancestry]); lines.push(["Race / ancestry", ancestry]); }
  if (background) { set.push(["background", background]); lines.push(["Background", background]); }
  return { kind: "statgen", title: "5e.tools Stat Generator", lines, warnings, set, lists: {} };
}

// ---------------------------------------------------------------- Fast Character
const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-" };
const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
// Text with line breaks kept (<br>, </p>), and a flat one-line version
const lines = (html: string) =>
  decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div)>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim();
const flat = (html: string) => lines(html).replace(/\s+/g, " ").trim();

// The inside of <div id="x"> ... </div> (nested divs counted)
function divById(html: string, id: string): string {
  const m = new RegExp(`<div[^>]*\\bid="${id}"[^>]*>`, "i").exec(html);
  if (!m) return "";
  const start = m.index + m[0].length;
  const tag = /<(\/?)div\b[^>]*>/gi;
  tag.lastIndex = start;
  let depth = 1;
  for (let t = tag.exec(html); t; t = tag.exec(html)) {
    depth += t[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, t.index);
  }
  return html.slice(start);
}
const paragraphs = (html: string): string[] => [...html.matchAll(/<p>([\s\S]*?)<\/p>/gi)].map((m) => m[1]);

function qpToString(s: string): string {
  const soft = s.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < soft.length; i++) {
    const c = soft[i];
    if (c === "=" && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
      bytes.push(parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (soft.charCodeAt(i) < 128) bytes.push(soft.charCodeAt(i));
    else bytes.push(...enc.encode(c));
  }
  return new TextDecoder("utf-8").decode(Uint8Array.from(bytes));
}

// The page itself out of a saved file: a single-file web page (.mhtml: the HTML is one part of a MIME message), or plain .html
export function fastCharacterHtml(file: string): string {
  if (/id="charsheet01"/.test(file) && !/^MIME-Version|^From:/m.test(file.slice(0, 2000))) return file;
  const b = /boundary="?([^"\r\n;]+)"?/i.exec(file.slice(0, 4000));
  if (!b) throw new Error("This does not look like a saved web page. Save the results page as \"Webpage, Single File\".");
  for (const part of file.split("--" + b[1])) {
    const cut = /\r?\n\r?\n/.exec(part);
    if (!cut) continue;
    const head = part.slice(0, cut.index);
    if (!/Content-Type:\s*text\/html/i.test(head)) continue;
    const body = part.slice(cut.index + cut[0].length);
    const enc = /Content-Transfer-Encoding:\s*(\S+)/i.exec(head)?.[1].toLowerCase();
    let html = body;
    if (enc === "quoted-printable") html = qpToString(body);
    else if (enc === "base64") {
      const bin = atob(body.replace(/\s+/g, ""));
      html = new TextDecoder("utf-8").decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
    }
    if (/id="charsheet01"/.test(html)) return html;
  }
  throw new Error("That page is not a Fast Character results page.");
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
};
const CASTER_ABILITY: Record<string, number> = { // value of the "Spellcasting ability" select
  wizard: 1, artificer: 1, cleric: 2, druid: 2, ranger: 2, bard: 3, sorcerer: 3, warlock: 3, paladin: 3,
};
const SELECT_ABIL = ["", "int", "wis", "cha", "str", "dex", "con"];

// "a, b (c, d), e" -> ["a", "b (c, d)", "e"]
const splitTop = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
};
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const dice = (s: string) => s.replace(/\s*([+-])\s*/g, " $1 ").trim(); // "1d6-1" -> "1d6 - 1"

export function parseFastCharacter(file: string): ImportPlan {
  const html = fastCharacterHtml(file);
  const el = (id: string) => divById(html, id);
  const one = (id: string) => flat(el(id));
  if (!one("charactername") && !one("STRscore")) throw new Error("That page is not a Fast Character results page.");

  const warnings: string[] = [];
  const set: [string, Val][] = [];
  const lists: Record<string, Record<string, Val>[]> = { traits: [], features: [], items: [], spells: [] };
  const preview: [string, string][] = [];
  const add = (id: string, v: Val) => set.push([id, v]);

  // --- name, classes, levels
  const name = one("charactername");
  if (name) { add("name", name.slice(0, 60)); preview.push(["Name", name]); }
  const classes = [...one("classlevel").matchAll(/([A-Za-z][A-Za-z' -]*?)\s+(\d{1,2})(?=\s|,|\/|&|$)/g)].slice(0, 3)
    .map((m) => ({ name: m[1].trim().replace(/^(and|&)\s+/i, ""), level: clampN(parseInt(m[2], 10), 1, 20) }));
  if (classes.length === 0) warnings.push("The class and level were not found.");
  const totalLevel = Math.max(1, classes.reduce((s, c) => s + c.level, 0));
  add("multiclass", classes.length > 1);
  add("level2", 0); add("level3", 0); // clear first, so the total can never pass 20 while setting
  if (classes[0]) { add("level", classes[0].level); add("className", classes[0].name.slice(0, 60)); }
  if (classes[1]) { add("level2", classes[1].level); add("className2", classes[1].name.slice(0, 60)); }
  if (classes[2]) { add("level3", classes[2].level); add("className3", classes[2].name.slice(0, 60)); }
  if (classes.length) preview.push(["Class & level", classes.map((c) => `${c.name} ${c.level}`).join(" / ")]);
  const race = one("race"), bg = one("background");
  if (race) add("ancestry", race.slice(0, 60));
  if (bg) add("background", bg.slice(0, 60));
  if (race || bg) preview.push(["Race · Background", [race, bg].filter(Boolean).join(" · ")]);

  // --- ability scores (final scores: the page does not split out race / background bonuses)
  const scores: Record<string, number> = {};
  for (const a of ABIL) {
    const n = parseInt(one(`${a.toUpperCase()}score`), 10);
    if (Number.isFinite(n)) { scores[a] = clampN(n, 1, 30); add(a, scores[a]); add(`${a}_bonus`, 0); }
    else warnings.push(`${ABIL_NAME[a]} was not found.`);
  }
  preview.push(["Ability scores", ABIL.map((a) => `${a.toUpperCase()} ${scores[a] ?? "?"}`).join("  ")]);

  // --- saving throws and skills (the page marks proficiency with * and expertise with **)
  const saveLines = lines(el("savingthrows")).split("\n");
  let saveCount = 0;
  for (const a of ABIL) {
    const re = new RegExp(`^[+-]\\d+\\s+${ABIL_NAME[a]}\\s+Saves\\s*(\\*{0,2})`, "i");
    const hit = saveLines.map((l) => re.exec(l.trim())).find(Boolean);
    const prof = hit ? hit[1].length > 0 : false;
    add(`savep_${a}`, prof);
    if (prof) saveCount++;
  }
  const profSkills: string[] = [];
  let skillsSeen = 0;
  for (const l of lines(el("skills")).split("\n")) {
    const m = /^([+-]\d+)\s+(.+?)\s*\((\w+)\)\s*(\*{0,2})\s*$/.exec(l.trim());
    if (!m) continue;
    skillsSeen++;
    const level = m[4].length >= 2 ? 2 : m[4].length === 1 ? 1 : 0;
    add(`skillp_${SKILL_ID(m[2])}`, level);
    if (level) profSkills.push(`${m[2]}${level === 2 ? " (expert)" : ""}`);
  }
  if (skillsSeen === 0) warnings.push("The skill list was not found.");
  preview.push(["Proficiencies", `${saveCount} saving throws; skills: ${profSkills.join(", ") || "none"}`]);

  // --- hit points, hit dice, armor class, speed, initiative
  const hp = parseInt(one("hitpoints"), 10);
  if (Number.isFinite(hp)) { add("hpMaxManualOn", true); add("hpMaxManual", clampN(hp, 1, 9999)); add("hp", clampN(hp, 0, 9999)); add("hitDiceUsed", 0); }
  const hitDice = [...one("hitdice").matchAll(/(\d+)\s*d\s*(\d+)/gi)].map((m) => parseInt(m[2], 10)).filter((d) => [6, 8, 10, 12].includes(d));
  if (hitDice[0]) add("hitDie", hitDice[0]);
  if (hitDice[1]) add("hitDie2", hitDice[1]);
  if (hitDice[2]) add("hitDie3", hitDice[2]);
  const ac = parseInt(one("armorclass"), 10);
  if (Number.isFinite(ac)) { add("acMode", 1); add("acManual", clampN(ac, 0, 40)); add("acBonus", 0); }
  const speed = parseInt(one("speed"), 10);
  if (Number.isFinite(speed)) add("speed", clampN(speed, 0, 500));
  const init = parseInt(one("initiative").replace(/^\+/, ""), 10);
  if (Number.isFinite(init) && scores.dex !== undefined) add("init_bonus", clampN(init - mod(scores.dex), -20, 20));
  preview.push(["HP · AC · Speed · Initiative", `${Number.isFinite(hp) ? hp : "?"} · ${Number.isFinite(ac) ? ac : "?"} · ${Number.isFinite(speed) ? speed : "?"} ft · ${one("initiative") || "?"}`]);
  warnings.push("Max HP and AC are set by hand to the numbers on the page (change them under Setup to calculate them instead).");

  // --- proficiencies & languages (text)
  const profs = paragraphs(el("proficiencies")).map(flat).filter(Boolean).join("\n");
  if (profs) add("profs", profs.slice(0, 4000));

  // --- the features, traits and spells sections
  const spec = el("specialabilities");
  const chunks = spec.split(/<br\s*\/?>/i);
  const personality: Record<string, string> = {};
  let appearance = "";
  const bullet = (p: string) => /^•/.test(flat(p)) ? flat(p).replace(/^•\s*/, "") : "";
  const alignment = /Alignment:\s*([^.]+)\./i.exec(flat(spec));
  if (alignment) add("alignment", alignment[1].trim().slice(0, 60));
  for (const chunk of chunks) {
    const ps = paragraphs(chunk);
    if (ps.length === 0) continue;
    const head = flat(ps[0]).replace(/\s*\[[^\]]*\]/g, "").trim();
    const bullets = ps.slice(1).map(bullet).filter(Boolean);
    if (/Background$/i.test(head)) {
      for (const b of bullets) {
        const m = /^(Traits?|Ideals?|Bonds?|Flaws?):\s*(.*)$/i.exec(b);
        if (m) personality[m[1].toLowerCase().replace(/s$/, "")] = m[2];
      }
    } else if (/Class Features$/i.test(head)) {
      for (const b of bullets) lists.features.push(featureRow(b));
    } else if (/Traits$/i.test(head)) {
      for (const b of bullets) {
        if (/^(Creature Type|Age|(Tiny|Small|Medium|Large|Huge) Size)/i.test(b)) appearance += (appearance ? "\n" : "") + b;
        else lists.traits.push(featureRow(b));
      }
    }
  }
  if (personality.trait) add("personality", personality.trait.slice(0, 4000));
  if (personality.ideal) add("ideals", personality.ideal.slice(0, 4000));
  if (personality.bond) add("bonds", personality.bond.slice(0, 4000));
  if (personality.flaw) add("flaws", personality.flaw.slice(0, 4000));
  if (appearance) add("appearance", appearance.slice(0, 4000));

  // --- spells: spellbook, cantrips, prepared lists with slots
  const specText = flat(spec);
  const names = (s: string) => splitTop(s.replace(/\.$/, "")).map((x) => x.trim()).filter(Boolean);
  const spellRows = new Map<string, Record<string, Val>>();
  const putSpell = (n: string, level: number, prepared: boolean) => {
    const key = n.toLowerCase();
    const cur = spellRows.get(key);
    if (cur) { if (prepared) cur.prepared = true; if (level >= 0 && cur.level === -1) cur.level = level; return cur; }
    const row: Record<string, Val> = { name: cap(n).slice(0, 80), level, prepared };
    spellRows.set(key, row);
    return row;
  };
  const cant = /Cantrips Known:\s*(.+?)(?=\s*Prepared Spells|$)/i.exec(specText);
  if (cant) for (const n of names(cant[1])) putSpell(n, 0, true);
  const slotLevels: number[] = [];
  for (const m of specText.matchAll(/(\d)(?:st|nd|rd|th) Level\s*\((\d+) slots?\):\s*(.+?)(?=\s*\d(?:st|nd|rd|th) Level\s*\(|$)/gi)) {
    const lv = parseInt(m[1], 10);
    slotLevels.push(lv);
    add(`slots${lv}_max`, clampN(parseInt(m[2], 10), 0, 9));
    add(`slots${lv}_used`, 0);
    for (const n of names(m[3])) putSpell(n, lv, true);
  }
  const book = /Spellbook[^:]*:\s*(.+?)(?=\s*Spellcasting\s*\[|$)/i.exec(specText);
  let guessed = false;
  if (book) {
    for (const n of names(book[1])) {
      if (!spellRows.has(n.toLowerCase())) { putSpell(n, 1, false); guessed = true; }
    }
  }
  if (guessed) warnings.push("The spellbook does not say each spell's level: spells that are only in the spellbook are set to level 1, please check them.");

  // --- weapons and "feats & special abilities" (under the attacks)
  const atk = el("attackactions");
  const cut = atk.search(/<div[^>]*id="labelmagicattacks"/i);
  const weaponPart = cut >= 0 ? atk.slice(0, cut) : atk;
  const featPart = cut >= 0 ? atk.slice(cut) : "";
  const weapons: { name: string; attack: string; damage: string; notes: string }[] = [];
  for (const p of paragraphs(weaponPart)) {
    const m = /<strong>([^<]+?)\.<\/strong>\s*<em>[^<]*Weapon Attack:<\/em>\s*([+-]\d+)\s*to hit/i.exec(p);
    if (!m) continue;
    const text = flat(p);
    const dmg = /(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+(\w+)\s+damage/i.exec(text);
    weapons.push({
      name: m[1].trim(), attack: `1d20 ${m[2][0] === "-" ? "-" : "+"} ${m[2].slice(1)}`,
      damage: dmg ? dice(dmg[1]) : "", notes: text.replace(/^[^.]*\.\s*/, "").slice(0, 1000),
    });
  }
  for (const p of paragraphs(featPart)) {
    const strong = /<strong>([\s\S]*?)<\/strong>/i.exec(p);
    if (!strong) continue;
    const label = flat(strong[1]).replace(/\s*\[[^\]]*\]/g, "").replace(/[:.]\s*$/, "").trim();
    const desc = flat(p.replace(strong[0], "")).replace(/^[:.\s]+/, "");
    const cantrip = /^(.*?)\s+Cantrip$/i.exec(label);
    if (cantrip) {
      const row = putSpell(cantrip[1], 0, true);
      const roll = /Hit:\s*(\d+d\d+(?:\s*[+-]\s*\d+)?)/i.exec(desc) ?? /(\d+d\d+(?:\s*[+-]\s*\d+)?)/.exec(desc);
      if (roll) row.roll = dice(roll[1]);
      row.notes = desc.slice(0, 1000);
    } else if (label) {
      lists.features.push({ name: label.slice(0, 80), desc: desc.slice(0, 1000) });
    }
  }
  lists.spells = [...spellRows.values()].sort((a, b) => Number(a.level) - Number(b.level));

  // --- spellcasting ability: from the class, checked against the spell save DC on the page
  const sc = flat(el("spellability"));
  const atkMod = parseInt(/Modifier\s*([+-]?\d+)/i.exec(sc)?.[1] ?? "", 10);
  const dc = parseInt(/DC\s*(\d+)/i.exec(sc)?.[1] ?? "", 10);
  if (Number.isFinite(dc)) {
    const pb = pbOf(totalLevel);
    const first = CASTER_ABILITY[(classes[0]?.name ?? "").toLowerCase()] ?? 0;
    const order = [first, 1, 2, 3].filter((v, i, arr) => v > 0 && arr.indexOf(v) === i);
    const pick = order.find((v) => scores[SELECT_ABIL[v]] !== undefined && 8 + pb + mod(scores[SELECT_ABIL[v]]) === dc);
    if (pick) {
      const m = mod(scores[SELECT_ABIL[pick]]);
      add("spellAbility", pick);
      add("spellDcBonus", clampN(dc - (8 + pb + m), -10, 20));
      if (Number.isFinite(atkMod)) add("spellAtkBonus", clampN(atkMod - (pb + m), -10, 20));
    } else warnings.push("The spellcasting ability could not be worked out from the save DC: choose it on the Spells tab.");
  }

  // --- coins, gems, carried gear
  const gear = /Carried Gear[^:]*:\s*([\s\S]*?)<\/p>/i.exec(html);
  const gearText = gear ? flat(gear[1]).replace(/\(This load[^)]*\)\.?/i, "").replace(/\.\s*$/, "") : "";
  for (const raw of splitTop(gearText)) {
    const m = /^(\w+)\s*\((\d+)\)\s+(.*)$/.exec(raw) ?? /^(\d+)\s+(?!sheets)(.*)$/.exec(raw);
    let qty = 1, text = raw;
    if (m && m.length === 4) { qty = NUMBER_WORDS[m[1].toLowerCase()] ?? parseInt(m[2], 10) ?? 1; text = m[3]; }
    else if (m) { qty = parseInt(m[1], 10) || 1; text = m[2]; }
    const paren = /^(.*?)\s*\((.*)\)\s*$/.exec(text);
    lists.items.push({ name: cap((paren ? paren[1] : text).trim()).slice(0, 80), qty: clampN(qty, 0, 9999), notes: paren ? paren[2].slice(0, 1000) : "" });
  }
  const coinsHtml = /Coins\s*&amp;\s*Gems:<\/strong>([\s\S]*?)<\/p>/i.exec(html);
  const coins = coinsHtml ? flat(coinsHtml[1]) : "";
  const coinList: string[] = [];
  for (const [word, field] of [["platinum", "pp"], ["gold", "gp"], ["electrum", "ep"], ["silver", "sp"], ["copper", "cp"]] as const) {
    const m = new RegExp(`(\\d[\\d,]*)\\s+${word}\\s+pieces?`, "i").exec(coins);
    const n = m ? parseInt(m[1].replace(/,/g, ""), 10) : 0;
    add(field, clampN(n, 0, 99_999_999));
    if (n) coinList.push(`${n} ${field}`);
  }
  const gems = /(\d+)\s+gems?\s*\(worth\s+(\d+)\s*g\.?p\.?\s*each\)/i.exec(coins);
  if (gems) lists.items.push({ name: "Gems", qty: parseInt(gems[1], 10), notes: `Worth ${gems[2]} gp each` });

  // weapons: put the attack and damage on the matching carried item, or add the weapon
  for (const w of weapons) {
    const hit = lists.items.find((i) => String(i.name).toLowerCase().startsWith(w.name.toLowerCase()));
    if (hit) { hit.attack = w.attack; hit.damage = w.damage; hit.equipped = true; if (w.notes) hit.notes = [hit.notes, w.notes].filter(Boolean).join("\n"); }
    else lists.items.push({ name: w.name.slice(0, 80), qty: 1, equipped: true, attack: w.attack, damage: w.damage, notes: w.notes });
  }
  if (gearText) warnings.push("Item weights are not on the page: Weight is 0 for every item.");

  preview.push(["Coins", coinList.join(", ") || "none"]);
  preview.push(["Items", `${lists.items.length}`]);
  preview.push(["Spells", `${lists.spells.length}${slotLevels.length ? `; slots at level ${slotLevels.join(", ")}` : ""}`]);
  preview.push(["Traits · Features", `${lists.traits.length} · ${lists.features.length}`]);
  for (const k of Object.keys(lists)) if (lists[k].length === 0) delete lists[k];
  return { kind: "fastcharacter", title: "Fast Character", lines: preview, warnings, set, lists };
}

function featureRow(b: string): Record<string, Val> {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(b);
  return m ? { name: m[1].trim().slice(0, 80), desc: m[2].slice(0, 1000) } : { name: b.slice(0, 80), desc: "" };
}

// ---------------------------------------------------------------- 5e.tools Bestiary (monster source data)
const SIZE_NAME: Record<string, string> = { T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan" };
const ALIGN_NAME: Record<string, string> = { L: "Lawful", N: "Neutral", C: "Chaotic", G: "Good", E: "Evil", U: "Unaligned", A: "Any alignment" };
const SPELL_ABIL: Record<string, number> = { int: 1, wis: 2, cha: 3, str: 4, dex: 5, con: 6 };
const SAVE_NAME: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };

// "{@hit 14}" -> "+14", "{@damage 1d10 + 8}" -> "1d10 + 8", "{@spell Fireball|XPHB}" -> "Fireball" ...
export function stripTags(text: string): string {
  let s = text;
  for (let k = 0; k < 4 && s.includes("{@"); k++) {
    s = s.replace(/\{@(\w+)(?: ([^{}]*))?\}/g, (_m, tag: string, body = "") => {
      const parts = String(body).split("|");
      const first = parts[0].trim();
      switch (tag) {
        case "hit": return /^[+-]/.test(first) ? first : `+${first}`;
        case "h": return "Hit: ";
        case "m": return "Miss: ";
        case "atkr": case "atk": {
          const t = first.split(",").map((x) => x.trim());
          const melee = t.some((x) => x.startsWith("m")), ranged = t.some((x) => x.startsWith("r"));
          return `${melee && ranged ? "Melee or Ranged" : ranged ? "Ranged" : "Melee"} Attack Roll:`;
        }
        case "actSave": return `${SAVE_NAME[first] ?? title(first)} Saving Throw:`;
        case "actSaveFail": return "Failure:";
        case "actSaveSuccess": return "Success:";
        case "actSaveSuccessOrFail": return "Failure or Success:";
        case "actTrigger": return "Trigger:";
        case "actResponse": return "Response:";
        case "recharge": return first ? `(Recharge ${first}${first === "6" ? "" : "–6"})` : "(Recharge 6)";
        case "dc": return `DC ${first}`;
        case "dice": case "damage": case "d20": case "chance": return first;
        default: return parts.length > 2 && parts[2] ? parts[2].trim() : first; // {@tag text|source|shown}
      }
    });
  }
  return s.replace(/\s+/g, " ").trim();
}
// Entries can be strings or nested objects (lists, named sub-entries): one plain text
export function entriesText(e: unknown): string {
  if (typeof e === "string") return stripTags(e);
  if (Array.isArray(e)) return e.map(entriesText).filter(Boolean).join("\n");
  if (e && typeof e === "object") {
    const o = e as { name?: string; entries?: unknown; items?: unknown; entry?: unknown };
    const body = entriesText(o.entries ?? o.items ?? o.entry ?? "");
    return o.name ? `${stripTags(o.name)}. ${body}` : body;
  }
  return "";
}
const crNumber = (cr: unknown): number => {
  const c = typeof cr === "object" && cr ? (cr as { cr?: unknown }).cr : cr;
  const t = String(c ?? "0");
  if (t.includes("/")) { const [a, b] = t.split("/").map(Number); return b ? a / b : 0; }
  return Number(t) || 0;
};
const crText = (cr: unknown) => String(typeof cr === "object" && cr ? (cr as { cr?: unknown }).cr ?? "" : cr ?? "");
const pbOfCr = (cr: number) => (cr < 1 ? 2 : 2 + Math.floor((Math.ceil(cr) - 1) / 4));
const signedNum = (v: unknown): number | null => {
  const n = parseInt(String(v ?? "").replace(/\s/g, ""), 10);
  return Number.isFinite(n) ? n : null;
};

// SRD 5.1 ("srd") or SRD 5.2 ("srd52"); 5e.tools marks them with true or with the SRD name of the monster
export const isSrd = (m: { srd?: unknown; srd52?: unknown }) => !!m.srd || !!m.srd52;

export function parseBestiary(input: string | object, note?: string): ImportPlan {
  let root: any = input;
  if (typeof input === "string") {
    try { root = JSON.parse(input); } catch { throw new Error("That is not a JSON file."); }
  }
  const mon = Array.isArray(root?.monster) ? root.monster[0] : Array.isArray(root) ? root[0] : root;
  if (!mon || typeof mon !== "object" || typeof mon.name !== "string" || !ABIL.every((a) => typeof mon[a] === "number")) {
    throw new Error("That file is not a 5e.tools monster (use \"Download Source Data\" on a Bestiary page).");
  }
  if (mon._copy) throw new Error("This monster is a copy of another one in 5e.tools; open that one and download its source data instead.");
  const warnings: string[] = note ? [note] : [];
  const set: [string, Val][] = [];
  const add = (id: string, v: Val) => set.push([id, v]);
  const lists: Record<string, Record<string, Val>[]> = { traits: [], features: [], items: [], spells: [] };
  const preview: [string, string][] = [];
  // Only SRD 5.1 / 5.2 content is openly licensed (Creative Commons); everything else belongs to its publisher
  if (!isSrd(mon)) {
    warnings.unshift(
      `Not SRD: "${mon.name}" (${mon.source ?? "unknown book"}) is not part of the SRD 5.1 or 5.2. It is fine for your own table, ` +
      "but do not share or publish it (for example in a paid community or a public library)."
    );
  }

  // --- who it is
  const name = String(mon.name).slice(0, 60);
  add("name", name);
  const cr = crNumber(mon.cr);
  const pb = pbOfCr(cr);
  // the sheet works the proficiency bonus out from the level: pick the level that gives the monster's bonus
  const level = clampN(4 * (pb - 2) + 1, 1, 20);
  add("multiclass", false); add("level2", 0); add("level3", 0);
  add("level", level);
  add("className", `Monster (CR ${crText(mon.cr) || "?"})`.slice(0, 60));
  const size = (Array.isArray(mon.size) ? mon.size : [mon.size]).map((x: string) => SIZE_NAME[x] ?? x).filter(Boolean).join(" or ");
  const typeObj = typeof mon.type === "object" && mon.type ? mon.type : { type: mon.type };
  const tags = Array.isArray(typeObj.tags) ? typeObj.tags.map((t: any) => (typeof t === "string" ? t : t?.tag)).filter(Boolean) : [];
  const typeText = `${title(String(typeObj.type ?? "creature"))}${tags.length ? ` (${tags.map((t: string) => title(t)).join(", ")})` : ""}`;
  add("ancestry", `${size ? size + " " : ""}${typeText}`.slice(0, 60));
  if (Array.isArray(mon.alignment)) {
    const al = mon.alignment.map((a: unknown) => (typeof a === "string" ? ALIGN_NAME[a] ?? a : "")).filter(Boolean).join(" ");
    if (al) add("alignment", al.slice(0, 60));
  }
  preview.push(["Name", name], ["Creature", `${size} ${typeText}`.trim()], ["Challenge", `CR ${crText(mon.cr) || "?"} (proficiency +${pb}; the sheet level is set to ${level} for that)`]);

  // --- abilities, saves, skills (proficiency is worked out from the numbers in the stat block)
  const sc: Record<string, number> = {};
  for (const a of ABIL) { sc[a] = clampN(Math.round(mon[a]), 1, 30); add(a, sc[a]); add(`${a}_bonus`, 0); }
  preview.push(["Ability scores", ABIL.map((a) => `${a.toUpperCase()} ${sc[a]}`).join("  ")]);
  const odd: string[] = [];
  for (const a of ABIL) {
    const v = signedNum(mon.save?.[a]);
    add(`savep_${a}`, v !== null);
    if (v !== null && v !== mod(sc[a]) + pb) odd.push(`${a.toUpperCase()} save ${v >= 0 ? "+" : ""}${v}`);
  }
  const skillAbility: Record<string, string> = {
    acrobatics: "dex", animal_handling: "wis", arcana: "int", athletics: "str", deception: "cha", history: "int", insight: "wis",
    intimidation: "cha", investigation: "int", medicine: "wis", nature: "int", perception: "wis", performance: "cha",
    persuasion: "cha", religion: "int", sleight_of_hand: "dex", stealth: "dex", survival: "wis",
  };
  const skills: string[] = [];
  for (const [id, ab] of Object.entries(skillAbility)) {
    const key = Object.keys(mon.skill ?? {}).find((k) => SKILL_ID(k) === id);
    const v = key ? signedNum(mon.skill[key]) : null;
    if (v === null) { add(`skillp_${id}`, 0); continue; }
    const steps = (v - mod(sc[ab])) / pb; // 0.5 half, 1 proficient, 2 expertise
    const lv = steps >= 1.5 ? 2 : steps >= 0.75 ? 1 : steps > 0 ? 0.5 : 0;
    add(`skillp_${id}`, lv);
    if (mod(sc[ab]) + Math.floor(lv * pb) !== v) odd.push(`${key} ${v >= 0 ? "+" : ""}${v}`);
    skills.push(`${title(key!.replace(/_/g, " "))} ${v >= 0 ? "+" : ""}${v}`);
  }
  preview.push(["Saves · Skills", `${Object.keys(mon.save ?? {}).map((a) => a.toUpperCase()).join(", ") || "none"} · ${skills.join(", ") || "none"}`]);
  if (odd.length) warnings.push(`These numbers do not follow the usual rule exactly; the sheet shows its own result: ${odd.join(", ")}.`);

  // --- HP, AC, speed, initiative
  const hpAvg = num(mon.hp?.average) ?? num(mon.hp);
  if (hpAvg !== null) {
    add("hpMaxManualOn", true); add("hpMaxManual", clampN(Math.round(hpAvg), 1, 9999)); add("hp", clampN(Math.round(hpAvg), 0, 9999)); add("hitDiceUsed", 0);
  } else warnings.push(mon.hp?.special ? `Hit points: ${stripTags(String(mon.hp.special))} (set them by hand).` : "No hit points in the file.");
  const die = /d(\d+)/.exec(String(mon.hp?.formula ?? ""));
  if (die && [6, 8, 10, 12].includes(Number(die[1]))) add("hitDie", Number(die[1]));
  const ac0 = Array.isArray(mon.ac) ? mon.ac[0] : mon.ac;
  const ac = num(ac0) ?? num(ac0?.ac);
  if (ac !== null) { add("acMode", 1); add("acManual", clampN(ac, 0, 40)); add("acBonus", 0); }
  const acFrom = Array.isArray(ac0?.from) ? ` (${ac0.from.map((x: string) => stripTags(x)).join(", ")})` : "";
  const sp = mon.speed ?? {};
  const speedOf = (v: unknown) => num(v) ?? num((v as { number?: unknown })?.number);
  const walk = speedOf(sp.walk) ?? 0;
  add("speed", clampN(walk, 0, 500));
  const otherSpeeds = ["burrow", "climb", "fly", "swim"].filter((k) => speedOf(sp[k])).map((k) => `${title(k)} ${speedOf(sp[k])} ft.${k === "fly" && sp.canHover ? " (hover)" : ""}`);
  const initProf = num(mon.initiative?.proficiency) ?? 0;
  const initBonus = num(mon.initiative?.initiative) !== null ? (num(mon.initiative?.initiative) as number) - mod(sc.dex) : initProf * pb;
  add("init_bonus", clampN(initBonus, -20, 20));
  preview.push(["HP · AC · Speed · Initiative", `${hpAvg ?? "?"} (${mon.hp?.formula ?? "-"}) · ${ac ?? "?"}${acFrom} · ${walk} ft${otherSpeeds.length ? ", " + otherSpeeds.join(", ") : ""} · ${mod(sc.dex) + initBonus >= 0 ? "+" : ""}${mod(sc.dex) + initBonus}`]);

  // --- the text block: senses, immunities, languages...
  const listText = (v: unknown): string =>
    Array.isArray(v) ? v.map((x) => (typeof x === "string" ? stripTags(x) : x && typeof x === "object" ? listText((x as any).immune ?? (x as any).resist ?? (x as any).vulnerable ?? (x as any).conditionImmune ?? "") + ((x as any).note ? ` ${stripTags((x as any).note)}` : "") : "")).filter(Boolean).join(", ") : "";
  const profLines = [
    otherSpeeds.length && `Speed: ${walk} ft., ${otherSpeeds.join(", ")}`,
    acFrom && `Armor: ${acFrom.slice(2, -1)}`,
    (mon.senses || mon.passive) && `Senses: ${[listText(mon.senses), mon.passive ? `Passive Perception ${mon.passive}` : ""].filter(Boolean).join(", ")}`,
    mon.vulnerable && `Vulnerabilities: ${listText(mon.vulnerable)}`,
    mon.resist && `Resistances: ${listText(mon.resist)}`,
    mon.immune && `Immunities: ${listText(mon.immune)}${mon.conditionImmune ? "; " + listText(mon.conditionImmune) : ""}`,
    !mon.immune && mon.conditionImmune && `Condition immunities: ${listText(mon.conditionImmune)}`,
    `Languages: ${listText(mon.languages) || "none"}`,
    `Challenge: ${crText(mon.cr) || "?"}${mon.cr?.xp ? ` (${mon.cr.xp} XP)` : ""}${mon.cr?.xpLair ? ` (${mon.cr.xpLair} XP in lair)` : ""}`,
    mon.source && `Source: ${mon.source}${mon.page ? ` p. ${mon.page}` : ""}`,
  ].filter(Boolean) as string[];
  add("profs", profLines.join("\n").slice(0, 4000));

  // --- traits, actions, bonus actions, reactions, legendary actions
  for (const t of mon.trait ?? []) lists.traits.push({ name: stripTags(String(t.name ?? "Trait")).slice(0, 80), desc: entriesText(t.entries).slice(0, 4000) });
  const section = (arr: unknown, prefix: string) => {
    for (const a of (Array.isArray(arr) ? arr : []) as { name?: string; entries?: unknown }[]) {
      const nm = stripTags(String(a.name ?? "Action"));
      const raw = JSON.stringify(a.entries ?? "");
      const textAll = entriesText(a.entries);
      const hit = /\{@hit ([+-]?\d+)\}/.exec(raw);
      const dmg = [...raw.matchAll(/\{@damage ([^}|]+)\}/g)].map((m) => dice(m[1]));
      if (hit || dmg.length) {
        // an attack or damage: an equipped "item", so the sheet can roll it
        const h = Number(hit?.[1]);
        lists.items.push({
          name: `${prefix}${nm}`.slice(0, 80), qty: 1, equipped: true,
          attack: hit ? `1d20 ${h < 0 ? "-" : "+"} ${Math.abs(h)}` : "", damage: dmg.join(" + "), notes: textAll.slice(0, 4000),
        });
      } else lists.features.push({ name: `${prefix}${nm}`.slice(0, 80), desc: textAll.slice(0, 4000) });
    }
  };
  section(mon.action, "");
  section(mon.bonus, "Bonus: ");
  section(mon.reaction, "Reaction: ");
  if (Array.isArray(mon.legendary) && mon.legendary.length) {
    const uses = mon.legendaryActions ?? 3;
    lists.features.push({
      name: "Legendary Actions",
      desc: `${uses} per round${mon.legendaryActionsLair ? ` (${mon.legendaryActionsLair} in lair)` : ""}, used right after another creature's turn.`,
    });
    section(mon.legendary, "Legendary: ");
  }
  section(mon.mythic, "Mythic: ");

  // --- spellcasting
  const sc0 = (mon.spellcasting ?? [])[0];
  if (sc0) {
    const head = JSON.stringify(sc0.headerEntries ?? "");
    const ab = typeof sc0.ability === "string" ? sc0.ability : "";
    if (SPELL_ABIL[ab]) {
      add("spellAbility", SPELL_ABIL[ab]);
      const m = mod(sc[ab]);
      const dc = /\{@dc (\d+)\}/.exec(head);
      const hit = /\{@hit ([+-]?\d+)\}/.exec(head);
      add("spellDcBonus", dc ? clampN(Number(dc[1]) - (8 + pb + m), -10, 20) : 0);
      add("spellAtkBonus", hit ? clampN(Number(hit[1]) - (pb + m), -10, 20) : 0);
    }
    const spellRow = (raw: string, freq: string) => {
      const nm = stripTags(raw);
      lists.spells.push({ name: nm.slice(0, 80), level: /cantrip/i.test(freq) ? 0 : 1, prepared: true, notes: freq });
    };
    for (const sp of sc0.will ?? []) spellRow(sp, "At will");
    for (const [k, arr] of Object.entries(sc0.daily ?? {})) for (const sp of arr as string[]) spellRow(sp, `${k.replace("e", "")}/day${k.endsWith("e") ? " each" : ""}`);
    for (const [lv, o] of Object.entries(sc0.spells ?? {})) for (const sp of ((o as { spells?: string[] }).spells ?? [])) {
      lists.spells.push({ name: stripTags(sp).slice(0, 80), level: Number(lv) || 0, prepared: true, notes: "" });
      const slots = num((o as { slots?: unknown }).slots);
      if (slots && Number(lv) > 0) { add(`slots${lv}_max`, clampN(slots, 0, 9)); add(`slots${lv}_used`, 0); }
    }
    if (sc0.will || sc0.daily) warnings.push("At-will and per-day spells are listed with level 1 (the stat block does not give their levels); the note on each says how often it can be cast.");
  }

  warnings.push("Max HP and AC are set by hand to the stat block's numbers. Attacks and damage are in the Inventory (Items) so they can be rolled.");
  preview.push(
    ["Traits · Features", `${lists.traits.length} · ${lists.features.length}`],
    ["Attacks (Items)", lists.items.map((i) => i.name).join(", ") || "none"],
    ["Spells", lists.spells.map((i) => i.name).join(", ") || "none"],
  );
  for (const k of Object.keys(lists)) if (lists[k].length === 0) delete lists[k];
  return { kind: "bestiary", title: "5e.tools Bestiary", lines: preview, warnings, set, lists };
}

// What to send to the server for a plan. "replace": the lists the plan fills are emptied first.
export type RowLike = { id: string };
export function planToChanges(
  plan: ImportPlan, current: Record<string, unknown>, replace: boolean
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = plan.set.map(([id, value]) => ({ set: id, value }));
  for (const [list, rows] of Object.entries(plan.lists)) {
    if (replace) for (const r of (current[list] as RowLike[] | undefined) ?? []) out.push({ list, row: r.id, remove: true });
    for (const row of rows) out.push({ list, add: row });
  }
  return out;
}
