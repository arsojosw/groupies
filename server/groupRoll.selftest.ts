// Run:  npx tsx groupRoll.selftest.ts      (from the server folder)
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
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "vtt-group-test-")));
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const G = await import("./groupRoll");
  const GM = { id: "gm", isGm: true }, P1 = { id: "p1", isGm: false }, P2 = { id: "p2", isGm: false };
  const tok = (id: string, label: string, ownerId: string | null, extra = {}) => ({ id, x: 0, y: 0, color: "#f00", label, size: 1, ownerId, hp: 5, maxHp: 5, ...extra });
  const setup = (engine: string) => {
    const camp = {
      id: "c" + Math.random(), gmId: "gm", memberIds: ["p1", "p2"], engine, sheets: {}, library: [], messages: [],
      maps: { m1: { id: "m1", name: "m", w: 100, h: 100, createdAt: 0, tokens: {} as Record<string, unknown> } }, activeMapId: "m1",
    } as unknown as Campaign;
    bindCampaign(camp);
    const t = camp.maps.m1.tokens as Record<string, unknown>;
    t.a = tok("a", "Jojo", "p1", { image: "/a.png" });
    t.b = tok("b", "Orc", null);
    t.c = tok("c", "Spy", "p2", { hidden: true });
    if (engine !== "dnd5e") t.e = tok("e", "Kip", "p2");
    if (engine === "dnd5e") {
      const sheet = (S.createSheet(camp, "p2") as { sheet: any }).sheet;
      S.changeSheet(camp, sheet, { set: "name", value: "Asta" }, GM);
      S.changeSheet(camp, sheet, { set: "str", value: 16 }, GM); // +3
      t.d = tok("d", "asta-token", "p2", { sheetId: sheet.id, image: "/t.png" });
    }
    return camp;
  };
  await test("default game: one die against a target; only player tokens that are not hidden", () => {
    const camp = setup("default");
    assert.equal(G.setupOf(camp).engine, "default");
    const r = G.startGroupRoll(camp, { sides: 12, dc: 7 }) as any;
    assert.deepEqual(r.gr.people.map((p: any) => p.name), ["Jojo", "Kip"]);
    assert.equal(r.gr.title, "Group roll d12");
    assert.match((G.rollFor(camp, { id: r.gr.id, tokenId: "a" }, P2) as any).error, /not your character/);
    const x = G.rollFor(camp, { id: r.gr.id, tokenId: "a" }, P1, () => 9) as any;
    assert.equal(x.roll.total, 9);
    assert.equal(x.roll.label, "Jojo: d12 vs Target 7 ✔");
    assert.equal(x.roll.img, "/a.png");
    assert.equal(x.outcome, undefined); // Kip has not rolled yet
    assert.match((G.rollFor(camp, { id: r.gr.id, tokenId: "a" }, GM) as any).error, /already rolled/);
  });
  await test("D&D 5e: rolls from the sheet (its modifier), sheet characters first, the sheet's name; GM rolls for anyone", () => {
    const camp = setup("dnd5e");
    const s = G.setupOf(camp);
    assert.ok(s.skills.some((x) => x.id === "athletics") && s.abilities.some((x) => x.id === "str" && x.name === "Strength"));
    assert.match((G.startGroupRoll(camp, { mode: "skill", key: "nope", dc: 15 }) as any).error, /skill/);
    const r = G.startGroupRoll(camp, { mode: "check", key: "str", dc: 15 }) as any;
    assert.deepEqual(r.gr.people.map((p: any) => p.name), ["Asta", "Jojo"]);
    assert.equal(r.gr.target, "DC 15");
    const a = G.rollFor(camp, { id: r.gr.id, tokenId: "d" }, P2) as any;
    assert.equal(a.roll.total - a.roll.rolls[0], 3);
    assert.match(a.roll.label, /^Asta: Strength check vs DC 15 [✔✘]$/);
    const b = G.rollFor(camp, { id: r.gr.id, tokenId: "a" }, GM, () => 20) as any; // no sheet: a plain d20
    assert.equal(b.roll.total, 20);
    assert.match(b.outcome, /Group Strength check \(DC 15\): [12] of 2 succeeded - the group succeeds/);
  });
  await test("initiative: no DC, from the sheet in D&D (d20 + initiative), the table's die otherwise; turn order at the end", () => {
    const camp = setup("dnd5e");
    const r = G.startGroupRoll(camp, { mode: "initiative" }) as any;
    assert.equal(r.gr.title, "Group initiative");
    const a = G.rollFor(camp, { id: r.gr.id, tokenId: "d" }, P2) as any;
    assert.equal(a.who, "d");
    assert.equal(a.roll.label, "Asta: Initiative");
    assert.equal(a.roll.formula.includes("1d20"), true);
    const b = G.rollFor(camp, { id: r.gr.id, tokenId: "a" }, P1, () => 30) as any;
    assert.equal(b.roll.label, "Jojo: Initiative");
    assert.match(b.outcome, /^Group initiative: Jojo 30, Asta \d+$/);
    const c = setup("default");
    const r2 = G.startGroupRoll(c, { mode: "initiative" }, 10) as any;
    assert.equal(r2.gr.sides, 10);
    assert.equal((G.rollFor(c, { id: r2.gr.id, tokenId: "a" }, P1, (s) => s) as any).roll.total, 10);
  });
  await test("the GM picks who rolls: 2 to 7 player characters", () => {
    const camp = setup("dnd5e");
    assert.deepEqual(G.setupOf(camp).people.map((x: any) => x.tokenId), ["d", "a"]);
    assert.match((G.startGroupRoll(camp, { mode: "check", key: "str", dc: 10, tokenIds: ["a"] }) as any).error, /at least 2/);
    assert.match((G.startGroupRoll(camp, { mode: "check", key: "str", dc: 10, tokenIds: ["a", "b", "c"] }) as any).error, /at least 2/); // GM token, hidden
    const r = G.startGroupRoll(camp, { mode: "check", key: "str", dc: 10, tokenIds: ["a", "d"] }) as any;
    assert.deepEqual(r.gr.people.map((x: any) => x.tokenId), ["d", "a"]);
  });
  await test("a closed or replaced group roll cannot be rolled", () => {
    const camp = setup("default");
    const r = G.startGroupRoll(camp, { sides: 20, dc: 10 }) as any;
    G.startGroupRoll(camp, { sides: 6, dc: 3 });
    assert.match((G.rollFor(camp, { id: r.gr.id, tokenId: "a" }, P1) as any).error, /over/);
    G.closeGroupRoll(camp);
    assert.equal(G.groupRollOf(camp), null);
    assert.match((G.startGroupRoll(camp, { sides: 7, dc: 3 }) as any).error, /die/);
  });
  console.log(`\n${passed} checks passed`);
}
main();
