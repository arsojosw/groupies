// Run:  npx tsx rooms.selftest.ts      (from the server folder)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.log(`  FAIL ${name}\n       ${(e as Error).message}`); process.exitCode = 1; }
}
async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-rooms-test-"));
  process.chdir(dir);
  // an old data file: one GM with one table, no rooms yet
  fs.writeFileSync("data.json", JSON.stringify({
    accounts: { g1: { id: "g1", name: "ana", role: "gm", campaignId: "c1", username: "ana", paid: true } },
    sessions: {}, log: [],
    campaigns: { c1: { id: "c1", name: "Old table", gmId: "g1", memberIds: [], messages: [], invites: [], assets: {}, maps: { m1: { id: "m1", name: "Map 1", w: 2000, h: 2000, tokens: {}, createdAt: 1 } }, activeMapId: "m1", library: [] } },
  }));
  const S = await import("./store");
  await S.loadDb();
  const gm = S.db.accounts.g1;
  await test("an existing table becomes the GM's first (default) room", () => {
    assert.deepEqual(gm.roomIds, ["c1"]);
    assert.equal(S.roomsOf(gm)[0].name, "Old table");
  });
  await test("more rooms: own id, own map, game system; the account keeps its last room", () => {
    const r = S.createRoom(gm, "  Goblin Market  ", "dnd5e");
    assert.equal(r.name, "Goblin Market");
    assert.equal(r.engine, "dnd5e");
    assert.equal(r.gmId, "g1");
    assert.equal(Object.keys(r.maps).length, 1);
    assert.deepEqual(S.roomsOf(gm).map((c) => c.id), ["c1", r.id]);
    assert.notEqual(r.id, "c1");
    assert.equal(gm.campaignId, "c1");
  });
  await test("a room session knows its room; an account session has none", () => {
    const a = S.newSession("g1");
    const b = S.newSession("g1", "c1");
    assert.equal(S.sessionRoom(a), undefined);
    assert.equal(S.sessionRoom(b), "c1");
    assert.equal(S.accountFromSession(b)?.id, "g1");
  });
  await test("room password: checked, a new one replaces the old one, none = open", async () => {
    const p1 = await S.hashSecret("dragon");
    assert.ok(await S.checkSecret("dragon", p1));
    assert.ok(!(await S.checkSecret("Dragon", p1)));
    const p2 = await S.hashSecret("wyvern");
    assert.ok(!(await S.checkSecret("dragon", p2)));
    assert.ok(await S.checkSecret("anything", undefined));
  });
  await test("a new GM gets a default room", async () => {
    const r = await S.createGm("bima", "password123", "");
    if ("error" in r) throw new Error(r.error);
    const rooms = S.roomsOf(r.account);
    assert.equal(rooms.length, 1);
    assert.equal(r.account.campaignId, rooms[0].id);
    assert.equal(rooms[0].name, "bima's room");
  });
  console.log(`\n${passed} checks passed`);
  process.exit();
}
main();
