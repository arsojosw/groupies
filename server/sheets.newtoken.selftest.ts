// Run:  npx tsx sheets.newtoken.selftest.ts      (from the server folder)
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
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-newtoken-test-"));
  process.chdir(tmp);
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const T = await import("./sheetTokens");
  const newCamp = (engine: string) => {
    const c = { id: "c1", gmId: "gm", memberIds: ["p1"], engine, sheets: {}, library: [], activeMapId: "m1", maps: { m1: { id: "m1", tokens: {} } } } as unknown as Campaign;
    bindCampaign(c);
    return c;
  };
  const tok = (camp: Campaign, extra: Partial<Token>) => {
    const t = { id: "t1", x: 0, y: 0, color: "#888", label: "Orc", size: 1, ownerId: null, hp: 10, maxHp: 10, ...extra } as Token;
    camp.tokens[t.id] = t;
    return t;
  };
  await test("a sheet with the token's name and HP is made and the token follows it", () => {
    const camp = newCamp("dnd5e");
    const t = tok(camp, { label: "Orc Chief", hp: 30, maxHp: 30 });
    const sh = T.createSheetForToken(camp, t)!;
    assert.ok(sh);
    assert.equal(t.sheetId, sh.id);
    const v = S.viewOf(camp, sh)!;
    assert.equal(v.name, "Orc Chief");
    assert.equal(v.hp, 30);
    assert.equal(v.hpMax, 30);
    assert.equal(t.hp, 30);
    assert.equal(t.maxHp, 30);
    assert.equal(t.label, "Orc Chief");
  });
  await test("the player of the token plays the sheet", () => {
    const camp = newCamp("dnd5e");
    const t = tok(camp, { ownerId: "p1" });
    const sh = T.createSheetForToken(camp, t)!;
    assert.equal(sh.ownerId, "p1");
    assert.equal(t.ownerId, "p1");
  });
  await test("no game engine: no sheet, the token is untouched", () => {
    const camp = newCamp("default");
    const t = tok(camp, {});
    assert.equal(T.createSheetForToken(camp, t), null);
    assert.equal(t.sheetId, undefined);
    assert.equal(t.hp, 10);
  });
  await test("a player who left the table does not stop the sheet", () => {
    const camp = newCamp("dnd5e");
    const t = tok(camp, { ownerId: "ghost" });
    const sh = T.createSheetForToken(camp, t);
    assert.ok(sh && t.sheetId === sh.id);
  });
  await new Promise((r) => setTimeout(r, 700));
  process.chdir(home);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows */ }
  console.log(`\n${passed} checks passed`);
}
main();
