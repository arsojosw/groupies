// Run:  npx tsx sheets.use.selftest.ts      (from the server folder)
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-use-test-"));
  process.chdir(tmp);
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const setup = () => {
    const camp = { id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, library: [], maps: {}, activeMapId: "m1" } as unknown as Campaign;
    bindCampaign(camp);
    const r = S.createSheet(camp, "p1") as { sheet: any };
    const sheet = r.sheet;
    S.changeSheet(camp, sheet, { set: "name", value: "Mira" }, GM);
    const add = (row: Record<string, unknown>) => {
      S.changeSheet(camp, sheet, { list: "items", add: row }, P1);
      const rows = sheet.values.items as any[];
      return rows[rows.length - 1].id as string;
    };
    return { camp, sheet, add };
  };
  const rows = (sheet: any) => sheet.values.items as any[];

  await test("use takes 1 from Qty and says who used what", () => {
    const { camp, sheet, add } = setup();
    const id = add({ name: "Potion", qty: 3, consumable: true });
    const r = S.useRow(camp, sheet, { list: "items", row: id }, P1) as any;
    assert.equal(r.ok, true);
    assert.equal(r.text, "Mira used Potion (2 left)");
    assert.equal(rows(sheet)[0].qty, 2);
  });
  await test("at 0 the item is removed", () => {
    const { camp, sheet, add } = setup();
    const id = add({ name: "Potion", qty: 1, consumable: true });
    const r = S.useRow(camp, sheet, { list: "items", row: id }, P1) as any;
    assert.equal(r.removed, true);
    assert.match(r.text, /the last one/);
    assert.equal(rows(sheet).length, 0);
  });
  await test("an item that is not ticked as consumable cannot be used", () => {
    const { camp, sheet, add } = setup();
    const id = add({ name: "Sword", qty: 1 });
    assert.ok("error" in S.useRow(camp, sheet, { list: "items", row: id }, P1));
    assert.equal(rows(sheet).length, 1);
  });
  await test("a locked list or another player's sheet stops it; the GM can still use", () => {
    const { camp, sheet, add } = setup();
    const id = add({ name: "Potion", qty: 2, consumable: true });
    assert.ok("error" in S.useRow(camp, sheet, { list: "items", row: id }, { id: "p2", isGm: false }));
    S.lockSheet(sheet, "items", true);
    assert.ok("error" in S.useRow(camp, sheet, { list: "items", row: id }, P1));
    assert.ok("ok" in S.useRow(camp, sheet, { list: "items", row: id }, GM));
    assert.equal(rows(sheet)[0].qty, 1);
  });
  await test("unknown list or row is refused", () => {
    const { camp, sheet } = setup();
    assert.ok("error" in S.useRow(camp, sheet, { list: "spells", row: "x" }, P1));
    assert.ok("error" in S.useRow(camp, sheet, { list: "items", row: "nope" }, P1));
    assert.ok("error" in S.useRow(camp, sheet, null, P1));
  });
  await test("changeMany applies a batch, keeps going past a bad change, and honours locks", () => {
    const { camp, sheet } = setup();
    const r = S.changeMany(camp, sheet, [
      { set: "str", value: 17 }, { set: "nope", value: 1 }, { list: "items", add: { name: "Rope", qty: 2 } }, { set: "gp", value: 40 },
    ], P1) as any;
    assert.equal(r.applied, 3);
    assert.equal(r.failed.length, 1);
    assert.equal(sheet.values.str, 17);
    assert.equal(rows(sheet).length, 1);
    S.lockSheet(sheet, "gp", true);
    const r2 = S.changeMany(camp, sheet, [{ set: "gp", value: 1 }, { set: "cp", value: 5 }], P1) as any;
    assert.equal(r2.applied, 1);
    assert.match(r2.failed[0], /locked/i);
    assert.ok("error" in S.changeMany(camp, sheet, [], P1));
    assert.ok("error" in S.changeMany(camp, sheet, new Array(401).fill({ set: "str", value: 1 }), P1));
  });
  console.log(`\n${passed} checks passed`);
}
main();
