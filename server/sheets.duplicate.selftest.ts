// Run:  npx tsx sheets.duplicate.selftest.ts      (from the server folder)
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
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-dup-test-"));
  process.chdir(tmp);
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const T = await import("./sheetTokens");
  const GM = { id: "gm", isGm: true };
  const newCamp = () => {
    const c = { id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, library: [], maps: {}, activeMapId: "m1" } as unknown as Campaign;
    bindCampaign(c);
    return c;
  };
  const saved = (camp: Campaign, sheetId?: string) => {
    camp.library.push({ id: "s1", label: "Goblin", color: "#080", size: 1, maxHp: 15, savedAt: 1, ...(sheetId ? { sheetId } : {}) } as any);
    camp.library.push({ id: "s2", label: "Other", color: "#080", size: 1, maxHp: 5, savedAt: 2 } as any);
  };
  await test("duplicating a saved token with a sheet copies the sheet too, and follows the copy", () => {
    const camp = newCamp();
    const r = S.createSheet(camp, "p1");
    if (!("sheet" in r)) throw new Error("x");
    S.changeSheet(camp, r.sheet, { set: "name", value: "Grub" }, GM);
    S.changeSheet(camp, r.sheet, { set: "str", value: 17 }, GM);
    S.setPortrait(camp, r.sheet, "/uploads/c1/a.png");
    S.lockSheet(r.sheet, "*", true);
    saved(camp, r.sheet.id);
    const d = T.duplicateSavedToken(camp, "s1", 200);
    assert.ok("saved" in d && d.sheet, JSON.stringify(d));
    assert.notEqual(d.saved.id, "s1");
    assert.equal(d.saved.label, "Goblin copy");
    assert.equal(camp.library[1].id, d.saved.id); // right below the original
    assert.notEqual(d.saved.sheetId, r.sheet.id);
    assert.equal(Object.keys(S.sheetsOf(camp)).length, 2);
    const v = S.viewOf(camp, d.sheet!)!;
    assert.equal(v.name, "Grub (copy)");
    assert.equal(d.sheet!.ownerId, null);
    assert.deepEqual(d.sheet!.locked ?? [], []);
    assert.equal(S.portraitOf(camp, d.sheet!), "/uploads/c1/a.png");
    assert.equal(S.viewOf(camp, r.sheet)!.name, "Grub"); // the original is untouched
    // changing the copy leaves the original alone
    S.changeSheet(camp, d.sheet!, { set: "str", value: 8 }, GM);
    assert.notDeepEqual(d.sheet!.values.str, r.sheet.values.str);
    // copying a copy does not pile up "(copy)"
    saved(camp, d.sheet!.id);
  });
  await test("a saved token without a sheet is just copied; a deleted sheet is not copied", () => {
    const camp = newCamp();
    saved(camp);
    const d = T.duplicateSavedToken(camp, "s1", 200);
    assert.ok("saved" in d && !d.sheet && d.saved.sheetId === undefined);
    camp.library[0].sheetId = "gone";
    const d2 = T.duplicateSavedToken(camp, "s1", 200);
    assert.ok("saved" in d2 && d2.saved.sheetId === undefined);
  });
  await test("limits: unknown token, full library, too many sheets", () => {
    const camp = newCamp();
    saved(camp);
    assert.ok("error" in T.duplicateSavedToken(camp, "nope", 200));
    assert.ok("error" in T.duplicateSavedToken(camp, "s1", 2));
    assert.equal(camp.library.length, 2);
  });
  await new Promise((r) => setTimeout(r, 700));
  process.chdir(home);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows */ }
  console.log(`\n${passed} checks passed`);
}
main();
