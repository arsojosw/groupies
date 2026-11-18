// Run:  npx tsx sheets.rolls.selftest.ts      (from the server folder)
// Rolling dice from a character sheet. Works in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Campaign, Roll } from "./store";
import { rollPlan } from "./engine/dice";
import { planRoll } from "./engine/formula";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
const none = () => 0;

class FakeSocket {
  handlers = new Map<string, (...a: any[]) => void>();
  constructor(public id: string) {}
  on(ev: string, cb: (...a: any[]) => void) { this.handlers.set(ev, cb); }
  emit() {}
  call(ev: string, payload?: unknown): Promise<any> {
    return new Promise((res) => this.handlers.get(ev)!(payload, res));
  }
}

async function main() {
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-rolls-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const S = await import("./sheets");
  const newCamp = () => ({ id: "c1", gmId: "gm", memberIds: ["p1", "p2"], engine: "dnd5e", sheets: {} }) as unknown as Campaign;
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const P2 = { id: "p2", isGm: false };
  const make = (camp: Campaign, owner: string | null) => {
    const r = S.createSheet(camp, owner);
    if (!("sheet" in r)) throw new Error("createSheet failed");
    return r.sheet;
  };
  const ref = () => 0;
  const plan = (f: string) => planRoll(f, ref as never);

  await test("dice: one group, a flat number, every die inside its sides", () => {
    for (let i = 0; i < 300; i++) {
      const r = rollPlan(plan("2d6 + 3"));
      assert.equal(r.rolls.length, 2);
      assert.ok(r.rolls.every((v) => v >= 1 && v <= 6));
      assert.equal(r.total, r.rolls[0] + r.rolls[1] + 3);
      assert.equal(r.sides, 6);
      assert.equal(r.mod, 3);
    }
  });
  await test("dice: the lowest roll is 1 and the highest is the number of sides", () => {
    assert.deepEqual(rollPlan(plan("3d8"), none).rolls, [1, 1, 1]);
    assert.deepEqual(rollPlan(plan("3d8"), () => 0.999999).rolls, [8, 8, 8]);
  });
  await test("dice: keep highest drops the lower die and the total ignores it", () => {
    const seq = [0.0, 0.96]; // 1 then 20
    let i = 0;
    const r = rollPlan(plan("2d20kh1 + 5"), () => seq[i++ % 2]);
    assert.deepEqual(r.rolls, [1, 20]);
    assert.deepEqual(r.keep, [false, true]);
    assert.equal(r.total, 20 + 5);
    i = 0;
    const l = rollPlan(plan("2d20kl1 - 2"), () => seq[i++ % 2]);
    assert.deepEqual(l.keep, [true, false]);
    assert.equal(l.total, 1 - 2);
  });
  await test("dice: mixed dice groups (1d8 + 3d6 + 2) add up and turn the 3D dice off", () => {
    const r = rollPlan(plan("1d8 + 3d6 + 2"));
    assert.equal(r.rolls.length, 4);
    assert.equal(r.groups.length, 2);
    assert.equal(r.sides, 0);
    assert.equal(r.total, r.rolls.reduce((a, b) => a + b, 0) + 2);
    assert.equal(r.formula, "1d8 + 3d6 + 2");
  });

  await test("a skill roll uses the sheet: stealth = d20 + the saved bonus", () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    S.changeSheet(camp, sh, { set: "name", value: "Mira" }, GM);
    S.changeSheet(camp, sh, { set: "dex", value: 16 }, GM); // +3
    S.changeSheet(camp, sh, { set: "skillp_stealth", value: 1 }, GM); // proficient, +2 at level 1
    const r = S.rollFromSheet(camp, sh, { roll: "skill_stealth" }, undefined, P1);
    assert.ok("rolled" in r, JSON.stringify(r));
    if (!("rolled" in r)) return;
    assert.equal(r.rolled.formula, "1d20 + 5");
    assert.match(r.rolled.label ?? "", /^Mira: /);
    assert.equal(r.rolled.total, r.rolled.rolls[0] + 5);
  });
  await test("advantage and disadvantage change the d20", () => {
    const camp = newCamp();
    const sh = make(camp, null);
    const a = S.rollFromSheet(camp, sh, { roll: "initiative" }, "adv", GM);
    const d = S.rollFromSheet(camp, sh, { roll: "initiative" }, "dis", GM);
    const n = S.rollFromSheet(camp, sh, { roll: "initiative" }, "banana", GM);
    assert.ok("rolled" in a && "rolled" in d && "rolled" in n);
    if (!("rolled" in a && "rolled" in d && "rolled" in n)) return;
    assert.match(a.rolled.formula, /^2d20kh1/);
    assert.match(d.rolled.formula, /^2d20kl1/);
    assert.match(n.rolled.formula, /^1d20/);
    assert.equal(a.rolled.keep.filter(Boolean).length, 1);
  });
  await test("a row roll (item damage) uses the formula typed on the row", () => {
    const camp = newCamp();
    const sh = make(camp, null);
    S.changeSheet(camp, sh, { list: "items", add: { name: "Sword", attack: "1d20 + 5", damage: "1d8 + 3" } }, GM);
    const row = (sh.values.items as { id: string }[])[0];
    const r = S.rollFromSheet(camp, sh, { list: "items", row: row.id, roll: "damage" }, undefined, GM);
    assert.ok("rolled" in r);
    if (!("rolled" in r)) return;
    assert.equal(r.rolled.formula, "1d8 + 3");
    assert.match(r.rolled.label ?? "", /Sword \(Damage\)/);
  });
  await test("potions: a Heal roll comes from the row; weights add up without floating point dust", () => {
    const camp = newCamp();
    const sh = make(camp, null);
    for (let i = 0; i < 3; i++) {
      S.changeSheet(camp, sh, { list: "items", add: { name: "Health Potion", qty: 1, weight: 0.1, heal: "2d4 + 2" } }, GM);
    }
    const row = (sh.values.items as { id: string }[])[0];
    const r = S.rollFromSheet(camp, sh, { list: "items", row: row.id, roll: "heal" }, undefined, GM);
    assert.ok("rolled" in r);
    if (!("rolled" in r)) return;
    assert.equal(r.rolled.formula, "2d4 + 2");
    assert.match(r.rolled.label ?? "", /Health Potion \(Heal\)/);
    assert.equal(S.viewOf(camp, sh)!.derived.weight_total, 0.3);
  });
  await test("bad rolls give a plain message and never crash", () => {
    const camp = newCamp();
    const sh = make(camp, null);
    S.changeSheet(camp, sh, { list: "items", add: { name: "Rock" } }, GM); // no formula on the row
    const row = (sh.values.items as { id: string }[])[0];
    const bad: unknown[] = [
      null, 5, "x", [], {}, { roll: 5 }, { roll: "nope" }, { roll: "__proto__" },
      { list: "items", row: "ghost", roll: "damage" }, { list: "items", row: row.id, roll: "damage" },
      { list: "nolist", row: "r", roll: "x" }, { list: 5, row: 5, roll: "damage" },
    ];
    for (const b of bad) {
      const r = S.rollFromSheet(camp, sh, b, undefined, GM);
      assert.ok("error" in r && r.error.length > 0, JSON.stringify(b));
    }
  });
  await test("only people who can see the sheet can roll from it", () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    assert.ok("rolled" in S.rollFromSheet(camp, sh, { roll: "initiative" }, undefined, P1));
    assert.ok("rolled" in S.rollFromSheet(camp, sh, { roll: "initiative" }, undefined, GM));
    assert.match((S.rollFromSheet(camp, sh, { roll: "initiative" }, undefined, P2) as { error: string }).error, /cannot roll/);
    S.lockSheet(sh, "*", true); // a locked sheet can still be rolled from
    assert.ok("rolled" in S.rollFromSheet(camp, sh, { roll: "initiative" }, undefined, P1));
    camp.engine = "default";
    assert.ok("error" in S.rollFromSheet(camp, sh, { roll: "initiative" }, undefined, GM));
  });

  await test("sheetRoll over a socket: posts to chat, whispers to the GM, rate limited", async () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    const posts: { to: string[] | null; roll: Roll }[] = [];
    const sock = new FakeSocket("s-p1");
    registerSheetHandlers(sock, { camp, acc: { id: "p1" }, isGm: false, postRoll: (to, roll) => posts.push({ to, roll }), tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    const a = await sock.call("sheetRoll", { id: sh.id, roll: { roll: "check_str" } });
    assert.equal(a.ok, true);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].to, null);
    assert.ok(posts[0].roll.label && posts[0].roll.rolls.length === 1);
    assert.equal(typeof a.total, "number");
    const w = await sock.call("sheetRoll", { id: sh.id, roll: { roll: "check_str" }, gmOnly: true });
    assert.equal(w.ok, true);
    assert.deepEqual([...(posts[1].to ?? [])].sort(), ["gm", "p1"]);
    assert.ok("error" in (await sock.call("sheetRoll", { id: "ghost", roll: { roll: "check_str" } })));
    assert.ok("error" in (await sock.call("sheetRoll", { id: sh.id, roll: { roll: "zzz" } })));
    assert.ok("error" in (await sock.call("sheetRoll", "garbage")));
    assert.equal(posts.length, 2);
    let limited = false;
    for (let i = 0; i < 30; i++) {
      const r = await sock.call("sheetRoll", { id: sh.id, roll: { roll: "check_str" } });
      if (r.error === "Slow down a little") limited = true;
    }
    assert.ok(limited);
    assert.ok(posts.length <= 20);
  });
  await test("another player cannot roll from my sheet over a socket", async () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    const posts: unknown[] = [];
    const s2 = new FakeSocket("s-p2");
    registerSheetHandlers(s2, { camp, acc: { id: "p2" }, isGm: false, postRoll: (_t, r) => posts.push(r), tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    const r = await s2.call("sheetRoll", { id: sh.id, roll: { roll: "initiative" } });
    assert.match(r.error, /cannot roll/);
    assert.equal(posts.length, 0);
  });

  console.log(`\n${passed} checks passed`);
  process.chdir(home); // Windows cannot delete the folder we are standing in
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a leftover temp folder is harmless */
  }
}
main();
