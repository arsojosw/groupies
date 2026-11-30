// Run:  npx tsx rest.selftest.ts      (from the server folder)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Campaign } from "./store";
let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.log(`  FAIL ${name}\n       ${(e as Error).message}`); process.exitCode = 1; }
}
async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-rest-test-"));
  process.chdir(tmp);
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const { takeRest, castSpell } = await import("./castSpell");
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const setup = () => {
    const camp = { id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, library: [], maps: {}, activeMapId: "m1" } as unknown as Campaign;
    bindCampaign(camp);
    const sheet = (S.createSheet(camp, "p1") as { sheet: any }).sheet;
    const set = (k: string, v: unknown) => S.changeSheet(camp, sheet, { set: k, value: v }, GM);
    set("name", "Asta"); set("level", 4); set("hitDie", 8); set("con", 14); // CON +2: max HP 8+2 + 3*(5+2) = 31
    set("hp", 5); set("slots1_max", 4); set("slots1_used", 3); set("pact_slots_max", 2); set("pact_level", 2); set("pact_slots_used", 2);
    set("exhaustion", 2); set("hitDiceUsed", 1);
    S.changeSheet(camp, sheet, { list: "features", add: { name: "Second Wind", uses: 1, used: 1, recharge: "short" } }, GM);
    S.changeSheet(camp, sheet, { list: "features", add: { name: "Arcane Recovery", uses: 1, used: 1, recharge: "long" } }, GM);
    return { camp, sheet };
  };
  await test("short rest: chosen Hit Dice heal roll + CON; pact slots and short-rest features back", () => {
    const { camp, sheet } = setup();
    const r = takeRest(camp, sheet, { kind: "short", dice: 2 }, P1, undefined, () => 5) as any;
    assert.equal(sheet.values.hp, 19); // 5 + 2 * (5 + 2)
    assert.equal(sheet.values.hitDiceUsed, 3);
    assert.equal(sheet.values.pact_slots_used, 0);
    assert.equal(sheet.values.slots1_used, 3); // normal slots stay
    assert.equal(sheet.values.features[0].used, 0);
    assert.equal(sheet.values.features[1].used, 1); // long rest only
    assert.match(r.text, /Asta takes a short rest: spends 2 Hit Dice \(d8 5, d8 5; \+2 CON each\) and heals 14 HP \(HP 19\/31\)/);
  });
  await test("short rest until full: stops when HP is full, never past the dice left", () => {
    const { camp, sheet } = setup();
    takeRest(camp, sheet, { kind: "short", untilFull: true }, P1, undefined, () => 8);
    assert.equal(sheet.values.hp, 31); // 5 + 10 + 10 + 10 -> full after 3 dice
    assert.equal(sheet.values.hitDiceUsed, 4);
    const r = takeRest(camp, sheet, { kind: "short", untilFull: true }, P1, undefined, () => 8) as any;
    assert.match(r.text, /no Hit Dice left|full HP/);
  });
  await test("long rest: HP, Hit Dice, all slots, features back; exhaustion -1", () => {
    const { camp, sheet } = setup();
    const r = takeRest(camp, sheet, { kind: "long" }, P1) as any;
    const v = sheet.values;
    assert.deepEqual([v.hp, v.hitDiceUsed, v.slots1_used, v.pact_slots_used, v.exhaustion, v.features[0].used, v.features[1].used], [31, 0, 0, 0, 1, 0, 0]);
    assert.match(r.text, /long rest: HP 31\/31, all Hit Dice and spell slots are back, exhaustion 2 → 1; 2 features can be used again/);
  });
  await test("a cantrip is cast without a slot", () => {
    const { camp, sheet } = setup();
    S.changeSheet(camp, sheet, { list: "spells", add: { name: "Light", level: 0 } }, P1);
    const row = (sheet.values.spells as any[])[0].id;
    assert.equal((castSpell(camp, sheet, { row, slot: 0 }, P1) as any).text, "Asta casts Light");
    assert.equal(sheet.values.slots1_used, 3);
  });
  console.log(`\n${passed} checks passed`);
}
main();
