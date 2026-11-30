// Run:  npx tsx engine/selftest.ts      (from the server folder)
import assert from "node:assert/strict";
import { dnd5e } from "../rulesets/dnd5e";
import { rulesetFor, isEngineId } from "../rulesets";
import {
  applyChange, computeDerived, defaultValues, resolveRoll, sanitizeValues, summaryOf, validateRuleset,
} from "./sheet";
import { FormulaError, evalFormula, planRoll } from "./formula";
import type { Row, Values } from "./types";

let passed = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${(e as Error).message}`);
    process.exitCode = 1;
  }
};

const rs = dnd5e;
const d = (v: Values) => computeDerived(rs, v).derived;
const make = (patch: Record<string, unknown>): Values => sanitizeValues(rs, { ...defaultValues(rs), ...patch });

console.log("Ruleset");
test("dnd5e ruleset validates with no problems", () => {
  const bad = validateRuleset(rs);
  assert.deepEqual(bad, []);
});
test("engine registry", () => {
  assert.equal(rulesetFor("dnd5e"), rs);
  assert.equal(rulesetFor("default"), null);
  assert.equal(isEngineId("dnd5e"), true);
  assert.equal(isEngineId("pf2e"), false);
});

console.log("Formulas");
test("maths and functions", () => {
  const ref = () => 0;
  assert.equal(evalFormula("2 + 3 * 4", ref), 14);
  assert.equal(evalFormula("floor((7 - 10) / 2)", ref), -2);
  assert.equal(evalFormula("max(1, min(5, 9))", ref), 5);
  assert.equal(evalFormula("if(3 > 2, 10, 20)", ref), 10);
  assert.equal(evalFormula("choose(2, 5, 6, 7)", ref), 7);
  assert.equal(evalFormula("clamp(15, 0, 10)", ref), 10);
  assert.equal(evalFormula("-(2 + 3)", ref), -5);
});
test("bad formulas are refused, never run", () => {
  const ref = (n: string) => {
    throw new FormulaError(`Unknown @${n}`);
  };
  for (const bad of ["", "1 +", "2 $ 3", "process.exit(1)", "@", "abs(1,2)", "foo(1)", "1 / 0", "@nope + 1"]) {
    assert.throws(() => evalFormula(bad, ref), FormulaError, bad);
  }
  assert.throws(() => evalFormula("(".repeat(60) + "1" + ")".repeat(60), () => 0), FormulaError);
  assert.throws(() => evalFormula("1d20 + 1", () => 0), FormulaError); // no dice in plain maths
});

console.log("5e numbers");
test("ability modifiers", () => {
  const cases: [number, number][] = [[1, -5], [8, -1], [9, -1], [10, 0], [11, 0], [15, 2], [20, 5], [30, 10]];
  for (const [score, mod] of cases) assert.equal(d(make({ str: score })).str_mod, mod, `score ${score}`);
});
test("ability bonus adds to the score, score is capped at 30", () => {
  assert.equal(d(make({ str: 14, str_bonus: 2 })).str_score, 16);
  assert.equal(d(make({ str: 30, str_bonus: 20 })).str_score, 30);
});
test("proficiency bonus by level", () => {
  const cases: [number, number][] = [[1, 2], [4, 2], [5, 3], [8, 3], [9, 4], [12, 4], [13, 5], [16, 5], [17, 6], [20, 6]];
  for (const [lvl, pb] of cases) assert.equal(d(make({ level: lvl })).pb, pb, `level ${lvl}`);
});
test("saving throws", () => {
  const v = make({ level: 5, dex: 16, savep_dex: true });
  assert.equal(d(v).save_dex, 3 + 3); // mod 3 + pb 3
  assert.equal(d(v).save_str, 0);
});
test("skills: none, half, proficient, expertise", () => {
  const base = { level: 5, dex: 16 }; // dex mod 3, pb 3
  assert.equal(d(make({ ...base })).skill_stealth, 3);
  assert.equal(d(make({ ...base, skillp_stealth: 0.5 })).skill_stealth, 3 + 1); // half of 3, rounded down
  assert.equal(d(make({ ...base, skillp_stealth: 1 })).skill_stealth, 3 + 3);
  assert.equal(d(make({ ...base, skillp_stealth: 2 })).skill_stealth, 3 + 6);
});
test("skill uses the right ability, passive perception", () => {
  const v = make({ wis: 14, str: 8, skillp_perception: 1, skillp_athletics: 1 }); // pb 2
  assert.equal(d(v).skill_perception, 2 + 2);
  assert.equal(d(v).skill_athletics, -1 + 2);
  assert.equal(d(v).passive_perception, 14);
});
test("hit points: average method, CON, extra per level, minimum 1 per level", () => {
  // level 3, d10, CON 14 (+2): 12 + 2 * 8 = 28
  assert.equal(d(make({ level: 3, hitDie: 10, con: 14 })).hpMax, 28);
  // extra 2 per level adds level * 2
  assert.equal(d(make({ level: 3, hitDie: 10, con: 14, hpLevelBonus: 2 })).hpMax, 34);
  // CON 3 (-4) with d6: level 1 gives 2, each later level gives at least 1
  assert.equal(d(make({ level: 2, hitDie: 6, con: 3 })).hpMax, 3);
  // by hand
  assert.equal(d(make({ level: 3, hitDie: 10, con: 14, hpMaxManualOn: true, hpMaxManual: 50 })).hpMax, 50);
});
test("current HP can never be above max HP", () => {
  const v = make({ level: 3, hitDie: 10, con: 14, hp: 999 });
  assert.equal(v.hp, 28);
  const lowered = applyChange(rs, v, { set: "level", value: 1 }); // max drops to 12
  assert.equal(lowered.hp, 12);
});
test("armor class", () => {
  assert.equal(d(make({ dex: 14 })).ac, 12);
  assert.equal(d(make({ dex: 14, acBonus: 2 })).ac, 14);
  assert.equal(d(make({ dex: 14, acMode: 1, acManual: 16, acBonus: 2 })).ac, 18);
});
test("initiative", () => {
  assert.equal(d(make({ dex: 16, init_bonus: 2 })).initiative, 5);
});
test("spell numbers", () => {
  const none = d(make({ int: 18 }));
  assert.equal(none.spell_dc, 0);
  const wiz = d(make({ level: 5, int: 18, spellAbility: 1 })); // pb 3, mod 4
  assert.equal(wiz.spell_mod, 4);
  assert.equal(wiz.spell_dc, 8 + 3 + 4);
  assert.equal(wiz.spell_attack, 3 + 4);
  const cleric = d(make({ level: 1, wis: 16, spellAbility: 2, spellDcBonus: 1 })); // pb 2, mod 3
  assert.equal(cleric.spell_dc, 8 + 2 + 3 + 1);
});
test("spell slots: used cannot pass max, left is calculated", () => {
  const v = make({ slots1_max: 4, slots1_used: 9 });
  assert.equal(v.slots1_used, 4);
  assert.equal(d(v).slots1_left, 0);
  assert.equal(d(make({ slots2_max: 3, slots2_used: 1 })).slots2_left, 2);
});
test("hit dice left", () => {
  assert.equal(d(make({ level: 5, hitDiceUsed: 2 })).hitDiceLeft, 3);
  assert.equal(make({ level: 5, hitDiceUsed: 99 }).hitDiceUsed, 5);
});
test("wealth and carrying capacity", () => {
  const x = d(make({ str: 15, cp: 100, sp: 10, ep: 2, gp: 5, pp: 1 }));
  assert.equal(x.carry_capacity, 225);
  assert.equal(x.wealth_gp, 1 + 1 + 1 + 5 + 10);
});

console.log("Lists");
test("add, edit and remove rows; weight total", () => {
  let v = make({});
  v = applyChange(rs, v, { list: "items", add: { name: "Rope", qty: 2, weight: 5 } });
  v = applyChange(rs, v, { list: "items", add: { name: "Dagger", qty: 1, weight: 1, attack: "1d20 + @dex_mod + @pb" } });
  const rows = v.items as Row[];
  assert.equal(rows.length, 2);
  assert.equal(d(v).weight_total, 11);
  v = applyChange(rs, v, { list: "items", row: rows[0].id, set: "qty", value: 4 });
  assert.equal(d(v).weight_total, 21);
  v = applyChange(rs, v, { list: "items", row: rows[0].id, remove: true });
  assert.equal((v.items as Row[]).length, 1);
  assert.equal(d(v).weight_total, 1);
});
test("list limits and unknown ids are refused", () => {
  let v = make({});
  assert.throws(() => applyChange(rs, v, { list: "nope", add: {} }));
  assert.throws(() => applyChange(rs, v, { set: "nope", value: 1 }));
  assert.throws(() => applyChange(rs, v, { list: "items", row: "ghost", remove: true }));
  for (let i = 0; i < 300; i++) v = applyChange(rs, v, { list: "items", add: { name: `i${i}` } });
  assert.throws(() => applyChange(rs, v, { list: "items", add: { name: "one too many" } }));
});

console.log("Cleaning");
test("bad input is cleaned, not trusted", () => {
  const v = sanitizeValues(rs, {
    level: 99, str: "abc", name: "A".repeat(500), hitDie: 7, skillp_stealth: "1", savep_str: "true", evil: "x",
    items: [{ name: "ok", qty: -5, weight: "3", id: "../bad id" }, "junk", null],
    gp: 1e12,
  });
  assert.equal(v.level, 20);
  assert.equal(v.str, 10);
  assert.equal((v.name as string).length, 60);
  assert.equal(v.hitDie, 8);
  assert.equal(v.skillp_stealth, 1);
  assert.equal(v.savep_str, true);
  assert.equal("evil" in v, false);
  assert.equal(v.gp, 99_999_999);
  const rows = v.items as Row[];
  assert.equal(rows.length, 3);
  assert.equal(rows[0].qty, 0);
  assert.equal(rows[0].weight, 3);
  assert.match(rows[0].id, /^[\w-]+$/);
});
test("text fields lose line breaks and control characters, long text keeps line breaks", () => {
  const v = sanitizeValues(rs, { name: "a\nb\u0007c", notes: "line1\nline2\u0007" });
  assert.equal(v.name, "a bc");
  assert.equal(v.notes, "line1\nline2");
});

console.log("Rolls");
test("roll buttons use the sheet numbers", () => {
  const v = make({ level: 5, str: 16, dex: 14, skillp_stealth: 1 }); // str +3, dex +2, pb 3
  assert.equal(resolveRoll(rs, v, { roll: "check_str" }).plan.notation, "1d20 + 3");
  assert.equal(resolveRoll(rs, v, { roll: "skill_stealth" }).plan.notation, "1d20 + 5");
  assert.equal(resolveRoll(rs, v, { roll: "initiative" }).plan.notation, "1d20 + 2");
  assert.equal(resolveRoll(rs, v, { roll: "death_save" }).plan.notation, "1d20");
  assert.equal(resolveRoll(rs, v, { roll: "skill_stealth" }).label, "Stealth");
});
test("advantage and disadvantage", () => {
  const v = make({ dex: 14 });
  assert.equal(resolveRoll(rs, v, { roll: "check_dex" }, "adv").plan.notation, "2d20kh1 + 2");
  assert.equal(resolveRoll(rs, v, { roll: "check_dex" }, "dis").plan.notation, "2d20kl1 + 2");
});
test("item and spell rolls come from the row, with @names from the sheet", () => {
  let v = make({ level: 5, str: 16 }); // str +3, pb 3
  v = applyChange(rs, v, { list: "items", add: { name: "Longsword", attack: "1d20 + @str_mod + @pb", damage: "1d8 + @str_mod" } });
  v = applyChange(rs, v, { list: "items", add: { name: "Club" } });
  const [sword, club] = v.items as Row[];
  const a = resolveRoll(rs, v, { list: "items", row: sword.id, roll: "attack" });
  assert.equal(a.plan.notation, "1d20 + 6");
  assert.equal(a.label, "Longsword (Attack)");
  assert.equal(resolveRoll(rs, v, { list: "items", row: sword.id, roll: "damage" }).plan.notation, "1d8 + 3");
  assert.throws(() => resolveRoll(rs, v, { list: "items", row: club.id, roll: "attack" }), /No formula/);
  v = applyChange(rs, v, { list: "spells", add: { name: "Fire thing", roll: "8d6" } });
  const sp = (v.spells as Row[])[0];
  assert.equal(resolveRoll(rs, v, { list: "spells", row: sp.id, roll: "cast" }).plan.notation, "8d6");
});
test("row columns can be used as @names inside the row's formula", () => {
  let v = make({});
  v = applyChange(rs, v, { list: "items", add: { name: "Odd", qty: 3, damage: "@qty d6" } });
  const r = (v.items as Row[])[0];
  assert.throws(() => resolveRoll(rs, v, { list: "items", row: r.id, roll: "damage" })); // "@qty d6" is not valid
  v = applyChange(rs, v, { list: "items", row: r.id, set: "damage", value: "2d6 + @qty" });
  assert.equal(resolveRoll(rs, v, { list: "items", row: r.id, roll: "damage" }).plan.notation, "2d6 + 3");
});
test("roll plans: several dice groups, keep highest, limits", () => {
  const ref = () => 0;
  assert.equal(planRoll("1d8 + 3d6 + 2", ref).notation, "1d8 + 3d6 + 2");
  assert.equal(planRoll("4d6kh3", ref).notation, "4d6kh3");
  assert.equal(planRoll("d20 - 1", ref).notation, "1d20 - 1");
  assert.equal(planRoll("2d20kl", ref).notation, "2d20kl1");
  assert.equal(planRoll("1d20 + (2 + 3) * 2", ref).notation, "1d20 + 10");
  for (const bad of ["5", "101d6", "1d1", "1d1001", "2d6 * 2", "3d6kh4", "1d20 - 1d4", "50d6 + 51d6"]) {
    assert.throws(() => planRoll(bad, ref), FormulaError, bad);
  }
});

console.log("Multiclass");
test("multiclass: total level of up to 3 classes sets the proficiency bonus (SRD table)", () => {
  // Fighter 3 + Wizard 2 = total 5 -> +3 (a single class of level 3 would give +2)
  const v = make({ multiclass: true, level: 3, level2: 2 });
  assert.equal(d(v).totalLevel, 5);
  assert.equal(d(v).pb, 3);
  // three classes: 8 + 6 + 3 = 17 -> +6
  assert.equal(d(make({ multiclass: true, level: 8, level2: 6, level3: 3 })).pb, 6);
  assert.equal(d(make({ multiclass: true, level: 4, level2: 4, level3: 1 })).pb, 4); // total 9
});
test("multiclass off: the other classes are ignored but kept", () => {
  const v = make({ multiclass: false, level: 3, level2: 4, level3: 2 });
  assert.equal(d(v).totalLevel, 3);
  assert.equal(d(v).pb, 2);
  assert.equal(v.level2, 4); // still saved, if the player turns multiclass on again
});
test("multiclass: total level can never pass 20 (the field being raised is cut)", () => {
  const rsAny = rs;
  let v = make({ multiclass: true, level: 15, level2: 3 });
  v = applyChange(rsAny, v, { set: "level2", value: 9 });
  assert.equal(d(v).totalLevel <= 20, true);
  assert.equal(v.level2, 5); // 20 - 15
  v = applyChange(rsAny, v, { set: "level3", value: 4 });
  assert.equal(v.level3, 0); // no room left
  assert.equal(d(v).totalLevel, 20);
  assert.equal(d(v).pb, 6);
});
test("multiclass: max HP uses each class's own hit die, first level full die", () => {
  // Fighter (d10) 3 + Wizard (d6) 2, CON 14 (+2):
  // level 1: 10 + 2 = 12; fighter levels 2-3: 2 * (6 + 2) = 16; wizard levels: 2 * (4 + 2) = 12 -> 40
  assert.equal(d(make({ multiclass: true, level: 3, hitDie: 10, level2: 2, hitDie2: 6, con: 14 })).hpMax, 40);
  // multiclass off: only class 1 counts (12 + 16 = 28)
  assert.equal(d(make({ multiclass: false, level: 3, hitDie: 10, level2: 2, hitDie2: 6, con: 14 })).hpMax, 28);
  // extra HP per level counts every level of every class: 5 levels * 1
  assert.equal(d(make({ multiclass: true, level: 3, hitDie: 10, level2: 2, hitDie2: 6, con: 14, hpLevelBonus: 1 })).hpMax, 45);
});
test("multiclass: hit dice left follow the total level; the summary shows the total level", () => {
  const v = make({ multiclass: true, level: 3, level2: 2, hitDiceUsed: 1 });
  assert.equal(d(v).hitDiceLeft, 4);
  assert.match(summaryOf(rs, v, d(v)), /^Lv 5/);
});

console.log(`\n${passed} checks passed${process.exitCode ? ", SOME FAILED" : ""}`);
