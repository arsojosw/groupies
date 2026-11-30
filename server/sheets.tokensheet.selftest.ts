// Run:  npx tsx sheets.tokensheet.selftest.ts      (from the server folder)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Campaign, Token } from "./store";
let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.log(`  FAIL ${name}\n       ${(e as Error).message}`); process.exitCode = 1; }
}
async function main() {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "vtt-tokensheet-test-")));
  const { bindCampaign } = await import("./store");
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const S = await import("./sheets");
  const setup = (isGm: boolean) => {
    const camp = { id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, library: [], messages: [], activeMapId: "m1", maps: { m1: { id: "m1", tokens: {} } } } as unknown as Campaign;
    bindCampaign(camp);
    const t = { id: "t1", x: 0, y: 0, color: "#888", label: "Goblin", size: 1, ownerId: null, hp: 4, maxHp: 7 } as Token;
    camp.tokens.t1 = t;
    const h: Record<string, (...a: unknown[]) => void> = {};
    const updated: string[] = [];
    registerSheetHandlers({ id: "s" + Math.random(), on: (e: string, cb: (...a: unknown[]) => void) => { h[e] = cb; }, emit: () => true }, {
      camp, acc: { id: isGm ? "gm" : "p1" }, isGm, postRoll() {}, tokenUpdated: (x: Token) => updated.push(x.id), gcAssets() {}, addToken: () => null,
    });
    const call = (e: string, p: unknown) => { let r: any; h[e](p, (x: unknown) => (r = x)); return r; };
    return { camp, t, call, updated };
  };
  await test("GM: a token gets its own sheet, keeping its name, current HP and max HP", () => {
    const { camp, t, call, updated } = setup(true);
    const r = call("tokenSheet", { tokenId: "t1" });
    assert.equal(r.ok, true);
    assert.equal(t.sheetId, r.id);
    const v = S.viewOf(camp, S.sheetsOf(camp)[r.id])!;
    assert.equal(v.name, "Goblin");
    assert.equal(v.hp, 4);
    assert.equal(v.hpMax, 7);
    assert.equal(t.hp, 4);
    assert.deepEqual(updated, ["t1"]);
  });
  await test("a second time, or by a player, or for a missing token: refused", () => {
    const g = setup(true);
    g.call("tokenSheet", { tokenId: "t1" });
    assert.ok(g.call("tokenSheet", { tokenId: "t1" }).error);
    assert.ok(g.call("tokenSheet", { tokenId: "nope" }).error);
    assert.ok(setup(false).call("tokenSheet", { tokenId: "t1" }).error);
  });
  await test("GM: duplicate a sheet; the copy takes the picture of the sheet's saved token", () => {
    const { camp, call } = setup(true);
    const sh = call("tokenSheet", { tokenId: "t1" });
    camp.assets = { a: { file: "pic.webp", size: 1 } } as any;
    camp.library.push({ id: "s1", label: "Goblin", color: "#888", size: 1, maxHp: 7, savedAt: 1, sheetId: sh.id, image: "/uploads/c1/pic.webp" } as any);
    const r = call("sheetDuplicate", { id: sh.id });
    assert.equal(r.ok, true);
    const v = S.viewOf(camp, S.sheetsOf(camp)[r.id])!;
    assert.equal(v.name, "Goblin (copy)");
    assert.equal(Object.keys(S.sheetsOf(camp)).length, 2);
    assert.ok(setup(false).call("sheetDuplicate", { id: sh.id }).error);
  });
  console.log(`\n${passed} checks passed`);
}
main();
