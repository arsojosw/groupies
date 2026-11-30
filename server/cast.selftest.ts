// Run:  npx tsx cast.selftest.ts      (from the server folder)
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-cast-test-"));
  process.chdir(tmp);
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const { castSpell } = await import("./castSpell");
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const setup = () => {
    const camp = { id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, library: [], maps: {}, activeMapId: "m1" } as unknown as Campaign;
    bindCampaign(camp);
    const sheet = (S.createSheet(camp, "p1") as { sheet: any }).sheet;
    S.changeSheet(camp, sheet, { set: "name", value: "Asta" }, GM);
    for (const [k, v] of [["slots1_max", 2], ["slots2_max", 1], ["slots1_used", 1]] as const) S.changeSheet(camp, sheet, { set: k, value: v }, GM);
    const add = (row: Record<string, unknown>) => {
      S.changeSheet(camp, sheet, { list: "spells", add: row }, P1);
      const rows = sheet.values.spells as any[];
      return rows[rows.length - 1].id as string;
    };
    return { camp, sheet, add };
  };
  await test("casting spends a slot of the chosen level and says so", () => {
    const { camp, sheet, add } = setup();
    const row = add({ name: "Charm Person", level: 1 });
    const r = castSpell(camp, sheet, { row, slot: 1 }, P1) as any;
    assert.equal(r.text, "Asta casts Charm Person at 1st level");
    assert.equal(sheet.values.slots1_used, 2);
    const r2 = castSpell(camp, sheet, { row, slot: 2 }, P1) as any;
    assert.equal(r2.text, "Asta casts Charm Person at 2nd level");
    assert.equal(sheet.values.slots2_used, 1);
  });
  await test("never below the spell's level; a cantrip spends no slot", () => {
    const { camp, sheet, add } = setup();
    assert.ok("error" in castSpell(camp, sheet, { row: add({ name: "Misty Step", level: 2 }), slot: 1 }, P1));
    assert.equal((castSpell(camp, sheet, { row: add({ name: "Light", level: 0 }), slot: 1 }, P1) as any).text, "Asta casts Light") // a cantrip spends no slot;
  });
  await test("no slot left: refused unless forced; a player's forced cast whispers the GM, the GM's does not", () => {
    const { camp, sheet, add } = setup();
    const row = add({ name: "Shield", level: 1 });
    castSpell(camp, sheet, { row, slot: 1 }, P1); // the last level 1 slot
    const r = castSpell(camp, sheet, { row, slot: 1 }, P1) as any;
    assert.equal(r.noSlot, true);
    const p = castSpell(camp, sheet, { row, slot: 1, force: true }, P1) as any;
    assert.equal(p.text, "Asta casts Shield at 1st level");
    assert.equal(p.gmNote, "Asta cast Shield at 1st level without a spell slot");
    assert.equal(sheet.values.slots1_used, 2);
    const g = castSpell(camp, sheet, { row, slot: 1, force: true }, GM) as any;
    assert.ok(g.ok && !g.gmNote);
  });
  await test("Pact Magic slots: their own level, never too low", () => {
    const { camp, sheet, add } = setup();
    for (const [k, v] of [["pact_slots_max", 2], ["pact_level", 3]] as const) S.changeSheet(camp, sheet, { set: k, value: v }, GM);
    const r = castSpell(camp, sheet, { row: add({ name: "Hex", level: 1 }), slot: "pact" }, P1) as any;
    assert.equal(r.text, "Asta casts Hex with a Pact Magic slot (3rd level)");
    assert.equal(sheet.values.pact_slots_used, 1);
    assert.ok("error" in castSpell(camp, sheet, { row: add({ name: "Dimension Door", level: 4 }), slot: "pact" }, P1));
  });
  await test("the GM's lock on the slots stops a player", () => {
    const { camp, sheet, add } = setup();
    S.lockSheet(sheet, "slots2_used", true);
    assert.ok("error" in castSpell(camp, sheet, { row: add({ name: "Hold Person", level: 2 }), slot: 2 }, P1));
  });
  console.log(`\n${passed} checks passed`);
}
main();
