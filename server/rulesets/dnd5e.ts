// D&D 5th edition character sheet, as data. Only the mechanics of making a character:
// abilities, proficiency, skills, saves, HP, AC, spell numbers, weight.
// NOT included on purpose: item lists, spell lists, class / subclass / ancestry / background
// content. Those arrive later as reference modules, typed by the GM or added with help.
import type { DerivedDef, FieldDef, LayoutNode, ListDef, Option, RollDef, Ruleset } from "../engine/types";

const ABILITIES = [
  { id: "str", label: "STR", name: "Strength" },
  { id: "dex", label: "DEX", name: "Dexterity" },
  { id: "con", label: "CON", name: "Constitution" },
  { id: "int", label: "INT", name: "Intelligence" },
  { id: "wis", label: "WIS", name: "Wisdom" },
  { id: "cha", label: "CHA", name: "Charisma" },
];

const SKILLS: { id: string; label: string; ability: string }[] = [
  { id: "acrobatics", label: "Acrobatics", ability: "dex" },
  { id: "animal_handling", label: "Animal Handling", ability: "wis" },
  { id: "arcana", label: "Arcana", ability: "int" },
  { id: "athletics", label: "Athletics", ability: "str" },
  { id: "deception", label: "Deception", ability: "cha" },
  { id: "history", label: "History", ability: "int" },
  { id: "insight", label: "Insight", ability: "wis" },
  { id: "intimidation", label: "Intimidation", ability: "cha" },
  { id: "investigation", label: "Investigation", ability: "int" },
  { id: "medicine", label: "Medicine", ability: "wis" },
  { id: "nature", label: "Nature", ability: "int" },
  { id: "perception", label: "Perception", ability: "wis" },
  { id: "performance", label: "Performance", ability: "cha" },
  { id: "persuasion", label: "Persuasion", ability: "cha" },
  { id: "religion", label: "Religion", ability: "int" },
  { id: "sleight_of_hand", label: "Sleight of Hand", ability: "dex" },
  { id: "stealth", label: "Stealth", ability: "dex" },
  { id: "survival", label: "Survival", ability: "wis" },
];

const PROFICIENCY: Option[] = [
  { value: 0, label: "-" },
  { value: 0.5, label: "Half" },
  { value: 1, label: "Prof" },
  { value: 2, label: "Expert" },
];

const SPELL_ABILITY: Option[] = [
  { value: 0, label: "None" },
  { value: 1, label: "INT" },
  { value: 2, label: "WIS" },
  { value: 3, label: "CHA" },
  { value: 4, label: "STR" },
  { value: 5, label: "DEX" },
  { value: 6, label: "CON" },
];

const fields: FieldDef[] = [];
const derived: DerivedDef[] = [];
const rolls: RollDef[] = [];

// ----- identity -----
fields.push(
  { id: "name", type: "text", label: "Name", max: 60 },
  // The picture of the character: an uploaded file of this table, set by the server only
  { id: "portrait", type: "text", label: "Portrait", max: 200, system: true },
  { id: "level", type: "number", label: "Level", default: 1, min: 1, max: 20, maxFormula: "20 - @lv2 - @lv3" },
  { id: "className", type: "text", label: "Class", max: 60 },
  { id: "subclass", type: "text", label: "Subclass", max: 60 },
  // Multiclass (SRD): up to 3 classes, total level at most 20. Class 1 is the fields above.
  {
    id: "multiclass", type: "check", label: "Allow multiclass (up to 3 classes)",
    hint: "Total level (max 20) sets the proficiency bonus. SRD: to take a level in a new class you need 13 or more in the main ability of your current class(es) and of the new class.",
  },
  { id: "level2", type: "number", label: "Level (class 2)", default: 0, min: 0, max: 19, maxFormula: "20 - @level - @lv3" },
  { id: "className2", type: "text", label: "Class 2", max: 60 },
  { id: "subclass2", type: "text", label: "Subclass 2", max: 60 },
  { id: "level3", type: "number", label: "Level (class 3)", default: 0, min: 0, max: 18, maxFormula: "20 - @level - @lv2" },
  { id: "className3", type: "text", label: "Class 3", max: 60 },
  { id: "subclass3", type: "text", label: "Subclass 3", max: 60 },
  { id: "ancestry", type: "text", label: "Ancestry / Race", max: 60 },
  { id: "alignment", type: "text", label: "Alignment", max: 60 },
  // Ids of reference entries (filled when a class, ancestry or background module is applied)
  { id: "ref_class", type: "text", label: "Class reference", max: 80 },
  { id: "ref_subclass", type: "text", label: "Subclass reference", max: 80 },
  { id: "ref_ancestry", type: "text", label: "Ancestry reference", max: 80 },
  { id: "ref_background", type: "text", label: "Background reference", max: 80 }
);
// Levels of the extra classes count only while multiclass is on. Proficiency bonus follows the TOTAL level (SRD table).
derived.push(
  { id: "lv2", label: "Class 2 level", formula: "if(@multiclass, @level2, 0)" },
  { id: "lv3", label: "Class 3 level", formula: "if(@multiclass, @level3, 0)" },
  { id: "totalLevel", label: "Total level", formula: "@level + @lv2 + @lv3" },
  { id: "pb", label: "Proficiency bonus", formula: "2 + floor((@totalLevel - 1) / 4)" }
);

// ----- abilities, checks, saves -----
for (const a of ABILITIES) {
  fields.push(
    { id: a.id, type: "number", label: a.label, default: 10, min: 1, max: 30 },
    { id: `${a.id}_bonus`, type: "number", label: `${a.label} bonus`, default: 0, min: -10, max: 20, hint: "Racial, items, other" },
    { id: `savep_${a.id}`, type: "check", label: `${a.label} save proficiency` }
  );
  derived.push(
    { id: `${a.id}_score`, label: `${a.label} score`, formula: `min(30, max(1, @${a.id} + @${a.id}_bonus))` },
    { id: `${a.id}_mod`, label: `${a.label} modifier`, formula: `floor((@${a.id}_score - 10) / 2)` },
    { id: `save_${a.id}`, label: `${a.label} save`, formula: `@${a.id}_mod + @savep_${a.id} * @pb` }
  );
  rolls.push(
    { id: `check_${a.id}`, label: `${a.name} check`, formula: `1d20 + @${a.id}_mod` },
    { id: `save_${a.id}`, label: `${a.name} save`, formula: `1d20 + @save_${a.id}` }
  );
}

// ----- skills -----
for (const s of SKILLS) {
  fields.push({ id: `skillp_${s.id}`, type: "select", label: `${s.label} proficiency`, options: PROFICIENCY, default: 0 });
  derived.push({ id: `skill_${s.id}`, label: s.label, formula: `@${s.ability}_mod + floor(@skillp_${s.id} * @pb)` });
  rolls.push({ id: `skill_${s.id}`, label: s.label, formula: `1d20 + @skill_${s.id}` });
}
derived.push({ id: "passive_perception", label: "Passive Perception", formula: "10 + @skill_perception" });

// ----- hit points, armor, initiative, speed -----
fields.push(
  { id: "hp", type: "number", label: "HP", default: 8, min: 0, max: 9999, maxFormula: "@hpMax" },
  { id: "hp_temp", type: "number", label: "Temp HP", default: 0, min: 0, max: 999 },
  {
    id: "hitDie", type: "select", label: "Hit die", default: 8,
    options: [6, 8, 10, 12].map((n) => ({ value: n, label: `d${n}` })),
  },
  { id: "hitDie2", type: "select", label: "Hit die (class 2)", default: 8, options: [6, 8, 10, 12].map((n) => ({ value: n, label: `d${n}` })) },
  { id: "hitDie3", type: "select", label: "Hit die (class 3)", default: 8, options: [6, 8, 10, 12].map((n) => ({ value: n, label: `d${n}` })) },
  { id: "hitDiceUsed", type: "number", label: "Hit dice used", default: 0, min: 0, max: 20, maxFormula: "@totalLevel" },
  { id: "hpLevelBonus", type: "number", label: "Extra HP per level", default: 0, min: 0, max: 20 },
  { id: "hpMaxManualOn", type: "check", label: "Set max HP by hand" },
  { id: "hpMaxManual", type: "number", label: "Max HP (by hand)", default: 8, min: 1, max: 9999 },
  { id: "acMode", type: "select", label: "AC", default: 0, options: [{ value: 0, label: "10 + DEX" }, { value: 1, label: "By hand" }] },
  { id: "acManual", type: "number", label: "AC (by hand)", default: 10, min: 0, max: 40 },
  { id: "acBonus", type: "number", label: "AC bonus", default: 0, min: -10, max: 20, hint: "Shield, magic, other" },
  { id: "init_bonus", type: "number", label: "Initiative bonus", default: 0, min: -20, max: 20 },
  { id: "speed", type: "number", label: "Speed (ft)", default: 30, min: 0, max: 500 },
  { id: "inspiration", type: "check", label: "Inspiration" },
  { id: "exhaustion", type: "number", label: "Exhaustion", default: 0, min: 0, max: 6 },
  { id: "death_success", type: "number", label: "Death save successes", default: 0, min: 0, max: 3 },
  { id: "death_fail", type: "number", label: "Death save failures", default: 0, min: 0, max: 3 }
);
derived.push(
  {
    id: "hpSuggested", label: "Max HP (average)",
    formula:
      // SRD: first level of the first class gives a full die, every other level (any class) the average of its class die
      "max(1, @hitDie + @con_mod) + (@level - 1) * max(1, floor(@hitDie / 2) + 1 + @con_mod)" +
      " + @lv2 * max(1, floor(@hitDie2 / 2) + 1 + @con_mod) + @lv3 * max(1, floor(@hitDie3 / 2) + 1 + @con_mod)" +
      " + @totalLevel * @hpLevelBonus",
  },
  { id: "hpMax", label: "Max HP", formula: "if(@hpMaxManualOn, @hpMaxManual, @hpSuggested)" },
  { id: "hitDiceLeft", label: "Hit dice left", formula: "max(0, @totalLevel - @hitDiceUsed)" },
  { id: "ac", label: "AC", formula: "if(@acMode == 1, @acManual, 10 + @dex_mod) + @acBonus" },
  { id: "initiative", label: "Initiative", formula: "@dex_mod + @init_bonus" }
);
rolls.push(
  { id: "initiative", label: "Initiative", formula: "1d20 + @initiative" },
  { id: "death_save", label: "Death saving throw", formula: "1d20" }
);

// ----- text on the character tab -----
fields.push({ id: "profs", type: "longtext", label: "Proficiencies & languages" });

// ----- spells -----
fields.push(
  { id: "spellAbility", type: "select", label: "Spellcasting ability", options: SPELL_ABILITY, default: 0 },
  { id: "spellDcBonus", type: "number", label: "Spell DC bonus", default: 0, min: -10, max: 20 },
  { id: "spellAtkBonus", type: "number", label: "Spell attack bonus", default: 0, min: -10, max: 20 }
);
derived.push(
  {
    id: "spell_mod", label: "Spellcasting modifier",
    formula: "choose(@spellAbility, 0, @int_mod, @wis_mod, @cha_mod, @str_mod, @dex_mod, @con_mod)",
  },
  { id: "spell_dc", label: "Spell save DC", formula: "if(@spellAbility == 0, 0, 8 + @pb + @spell_mod + @spellDcBonus)" },
  { id: "spell_attack", label: "Spell attack bonus", formula: "if(@spellAbility == 0, 0, @pb + @spell_mod + @spellAtkBonus)" }
);
rolls.push({ id: "spell_attack", label: "Spell attack", formula: "1d20 + @spell_attack" });
for (let n = 1; n <= 9; n++) {
  fields.push(
    { id: `slots${n}_max`, type: "number", label: `Level ${n} slots`, default: 0, min: 0, max: 9 },
    { id: `slots${n}_used`, type: "number", label: `Level ${n} used`, default: 0, min: 0, max: 9, maxFormula: `@slots${n}_max` }
  );
  derived.push({ id: `slots${n}_left`, label: `Level ${n} left`, formula: `max(0, @slots${n}_max - @slots${n}_used)` });
}
// Pact Magic (Warlock): a few slots, all of one level, back on a short rest; kept apart from the other slots
fields.push(
  { id: "pact_slots_max", type: "number", label: "Pact Magic slots", default: 0, min: 0, max: 4 },
  { id: "pact_slots_used", type: "number", label: "Pact Magic used", default: 0, min: 0, max: 4, maxFormula: "@pact_slots_max" },
  { id: "pact_level", type: "number", label: "Pact slot level", default: 1, min: 1, max: 5 }
);

// ----- inventory -----
for (const c of ["cp", "sp", "ep", "gp", "pp"]) {
  fields.push({ id: c, type: "number", label: c.toUpperCase(), default: 0, min: 0, max: 99_999_999 });
}
derived.push(
  { id: "wealth_gp", label: "Wealth (gp)", formula: "@cp / 100 + @sp / 10 + @ep / 2 + @gp + @pp * 10" },
  { id: "carry_capacity", label: "Carrying capacity (lb)", formula: "@str_score * 15" }
);

// ----- background and notes -----
for (const [id, label] of [
  ["background", "Background"],
] as const) fields.push({ id, type: "text", label, max: 60 });
for (const [id, label] of [
  ["personality", "Personality traits"],
  ["ideals", "Ideals"],
  ["bonds", "Bonds"],
  ["flaws", "Flaws"],
  ["appearance", "Appearance"],
  ["backstory", "Backstory"],
  ["notes", "Notes"],
] as const) fields.push({ id, type: "longtext", label });

// ----- lists -----
const lists: ListDef[] = [
  {
    id: "traits", label: "Ancestry / racial traits", max: 60, titleField: "name",
    columns: [
      { id: "name", type: "text", label: "Name", max: 80 },
      { id: "desc", type: "longtext", label: "Description" },
    ],
  },
  {
    id: "features", label: "Class & other features", max: 100, titleField: "name",
    columns: [
      { id: "name", type: "text", label: "Name", max: 80 },
      { id: "lvl", type: "number", label: "Level", default: 1, min: 0, max: 20 },
      { id: "uses", type: "number", label: "Uses", default: 0, min: 0, max: 99, hint: "How many times it can be used (0 = no limit)" },
      { id: "used", type: "number", label: "Used", default: 0, min: 0, max: 99 },
      { id: "recharge", type: "select", label: "Comes back on", default: "", options: [
        { value: "", label: "-" }, { value: "short", label: "Short or long rest" }, { value: "long", label: "Long rest" },
      ] },
      { id: "desc", type: "longtext", label: "Description" },
    ],
  },
  {
    id: "items", label: "Items", max: 300, titleField: "name",
    columns: [
      { id: "name", type: "text", label: "Name", max: 80 },
      { id: "qty", type: "number", label: "Qty", default: 1, min: 0, max: 9999 },
      { id: "weight", type: "number", label: "Weight (lb)", default: 0, min: 0, max: 9999 },
      { id: "equipped", type: "check", label: "Equipped" },
      { id: "consumable", type: "check", label: "Consumable", hint: "Tick for potions, scrolls, ammo: a Use button takes 1 from Qty" },
      { id: "attack", type: "text", label: "Attack roll", max: 120, formula: true, hint: "e.g. 1d20 + @str_mod + @pb" },
      { id: "damage", type: "text", label: "Damage roll", max: 120, formula: true, hint: "e.g. 1d8 + @str_mod" },
      { id: "heal", type: "text", label: "Heal roll", max: 120, formula: true, hint: "e.g. 2d4 + 2 (potions)" },
      { id: "notes", type: "longtext", label: "Description / notes" },
    ],
    consumable: { flag: "consumable", qty: "qty", label: "Use" },
    totals: [{ id: "weight_total", label: "Weight carried (lb)", sum: "@qty * @weight" }],
    rolls: [
      { id: "attack", label: "Attack", field: "attack" },
      { id: "damage", label: "Damage", field: "damage" },
      { id: "heal", label: "Heal", field: "heal" },
    ],
  },
  {
    id: "spells", label: "Spells", max: 300, titleField: "name",
    columns: [
      { id: "name", type: "text", label: "Name", max: 80 },
      { id: "level", type: "number", label: "Level (0 = cantrip)", default: 0, min: 0, max: 9 },
      { id: "prepared", type: "check", label: "Prepared" },
      { id: "school", type: "text", label: "School", max: 40 },
      { id: "castTime", type: "text", label: "Casting time", max: 60 },
      { id: "range", type: "text", label: "Range", max: 60 },
      { id: "components", type: "text", label: "Components", max: 80 },
      { id: "duration", type: "text", label: "Duration", max: 60 },
      { id: "concentration", type: "check", label: "Concentration" },
      { id: "roll", type: "text", label: "Roll", max: 120, formula: true, hint: "e.g. 8d6 or 1d20 + @spell_attack" },
      { id: "notes", type: "longtext", label: "Description / notes" },
    ],
    rolls: [{ id: "cast", label: "Roll", field: "roll" }],
  },
];

// ----- layout -----
// Modifiers and bonuses are shown with a sign (+3, -1)
const SIGNED = /(_mod|^save_|^skill_|^initiative$|^spell_attack$)/;
const statrows = (items: { label: string; inputs?: string[]; value?: string; roll?: string }[]): LayoutNode[] =>
  items.map((i) => ({ kind: "statrow", ...i, signed: !!i.value && SIGNED.test(i.value) }));

const characterTab: LayoutNode[] = [
  { kind: "group", items: [
    { kind: "columns", widths: [1, 5], items: [
      { kind: "portrait" },
      { kind: "stack", items: [
        { kind: "grid", columns: 3, fields: ["name", "ancestry", "background"] },
        { kind: "grid", columns: 3, fields: ["level", "className", "subclass"] },
        { kind: "grid", columns: 3, showIf: "multiclass", fields: ["level2", "className2", "subclass2"] },
        { kind: "grid", columns: 3, showIf: "multiclass", fields: ["level3", "className3", "subclass3"] },
        { kind: "grid", columns: 6, compact: true, fields: ["hp", "hp_temp", "hpMax", "ac", "speed", "exhaustion"] },
      ] },
    ] },
  ] },
  // Left: ability scores and saving throws. Right: skills.
  { kind: "columns", widths: [2.9, 3.1], items: [
    { kind: "stack", items: [
      { kind: "group", title: "Ability scores", items: statrows(
        ABILITIES.map((a) => ({ label: a.name, inputs: [a.id, `${a.id}_bonus`], value: `${a.id}_mod`, roll: `check_${a.id}` }))
      ) },
      { kind: "group", title: "Saving throws", items: statrows(
        ABILITIES.map((a) => ({ label: a.name, inputs: [`savep_${a.id}`], value: `save_${a.id}`, roll: `save_${a.id}` }))
      ) },
      { kind: "group", items: [
        ...statrows([
          { label: "Initiative", inputs: ["init_bonus"], value: "initiative", roll: "initiative" },
          { label: "Death saves", inputs: ["death_success", "death_fail"], roll: "death_save" },
        ]),
        { kind: "grid", columns: 2, fields: ["passive_perception", "inspiration"] },
      ] },
    ] },
    { kind: "group", title: "Skills", badge: "pb", items: statrows(
      SKILLS.map((s) => ({
        label: `${s.label} (${s.ability.toUpperCase()})`, inputs: [`skillp_${s.id}`], value: `skill_${s.id}`, roll: `skill_${s.id}`,
      }))
    ) },
  ] },
  { kind: "list", id: "traits" },
  { kind: "list", id: "features" },
  { kind: "group", title: "Proficiencies & languages", items: [{ kind: "grid", columns: 1, fields: ["profs"] }] },
];

const setupTab: LayoutNode[] = [
  { kind: "group", title: "Import a character", items: [{ kind: "import", formats: ["statgen", "fastcharacter", "bestiary"] }] },
  { kind: "group", title: "Classes", items: [
    { kind: "grid", columns: 1, fields: ["multiclass"] },
    { kind: "grid", columns: 3, showIf: "multiclass", fields: ["totalLevel", "hitDie2", "hitDie3"] },
  ] },
  { kind: "group", title: "Hit points & armor setup", items: [
    { kind: "grid", columns: 3, fields: ["hitDie", "hitDiceUsed", "hitDiceLeft"] },
    { kind: "grid", columns: 3, fields: ["hpLevelBonus", "hpSuggested", "hpMaxManualOn"] },
    { kind: "grid", columns: 3, fields: ["hpMaxManual", "acMode", "acManual"] },
    { kind: "grid", columns: 1, fields: ["acBonus"] },
  ] },
];

const inventoryTab: LayoutNode[] = [
  { kind: "group", title: "Coins", items: [
    { kind: "grid", columns: 5, fields: ["cp", "sp", "ep", "gp", "pp"] },
    { kind: "grid", columns: 3, fields: ["wealth_gp", "weight_total", "carry_capacity"] },
  ] },
  { kind: "list", id: "items" },
];

const spellsTab: LayoutNode[] = [
  { kind: "group", title: "Spellcasting", items: [
    { kind: "grid", columns: 3, fields: ["spellAbility", "spellDcBonus", "spellAtkBonus"] },
    ...statrows([
      { label: "Spell save DC", value: "spell_dc" },
      { label: "Spell attack", value: "spell_attack", roll: "spell_attack" },
    ]),
  ] },
  { kind: "group", title: "Spell slots", items: statrows(
    Array.from({ length: 9 }, (_, i) => ({
      label: `Level ${i + 1}`, inputs: [`slots${i + 1}_max`, `slots${i + 1}_used`], value: `slots${i + 1}_left`,
    }))
  ) },
  { kind: "list", id: "spells" },
];

const storyTab: LayoutNode[] = [
  { kind: "group", title: "Personality", items: [
    { kind: "grid", columns: 1, fields: ["alignment"] },
    { kind: "grid", columns: 2, fields: ["personality", "ideals", "bonds", "flaws"] },
  ] },
  { kind: "group", title: "Notes", items: [{ kind: "grid", columns: 1, fields: ["appearance", "backstory", "notes"] }] },
];

export const dnd5e: Ruleset = {
  id: "dnd5e",
  name: "D&D 5th edition",
  version: 1,
  attribution:
    "The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, " +
    "available at https://creativecommons.org/licenses/by/4.0/legalcode.",
  fields,
  derived,
  lists,
  rolls,
  tabs: [
    { id: "character", label: "Character", items: characterTab },
    { id: "inventory", label: "Inventory", items: inventoryTab },
    { id: "spells", label: "Spells", items: spellsTab },
    { id: "story", label: "Story", items: storyTab },
    { id: "setup", label: "Setup", items: setupTab },
  ],
  bindings: { name: "name", hp: "hp", hpMax: "hpMax", initiative: "initiative", portrait: "portrait" },
  library: [
    { list: "traits", label: "Trait" },
    { list: "features", label: "Class feature" },
    { list: "items", label: "Item" },
    { list: "spells", label: "Spell" },
  ],
  summary: [
    { id: "totalLevel", prefix: "Lv " },
    { id: "className" },
    { id: "subclass" },
    { id: "ancestry" },
    { id: "ac", prefix: "AC " },
  ],
};
