// Run:  npx tsx sheets.content.selftest.ts      (from the server folder)
// Library Contents: the GM types entries, everybody adds them to sheets. Works in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Campaign } from "./store";
import type { Row } from "./engine/types";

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

class FakeSocket {
  handlers = new Map<string, (...a: any[]) => void>();
  got: [string, any][] = [];
  constructor(public id: string) {}
  on(ev: string, cb: (...a: any[]) => void) { this.handlers.set(ev, cb); }
  emit(ev: string, v?: unknown) { this.got.push([ev, v]); }
  call(ev: string, payload?: unknown): Promise<any> {
    return new Promise((res) => this.handlers.get(ev)!(payload, res));
  }
}

async function main() {
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-content-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const S = await import("./sheets");
  const C = await import("./contents");
  const newCamp = () => ({ id: "c1", gmId: "gm", memberIds: ["p1", "p2"], engine: "dnd5e", sheets: {}, maps: {} }) as unknown as Campaign;
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const P2 = { id: "p2", isGm: false };
  const sheet = (camp: Campaign, owner: string | null) => {
    const r = S.createSheet(camp, owner);
    if (!("sheet" in r)) throw new Error("createSheet failed");
    return r.sheet;
  };
  const rows = (sh: { values: Record<string, unknown> }, list: string) => (sh.values[list] as Row[]) ?? [];

  await test("the ruleset names the four types that can be kept", () => {
    const rs = S.rulesetOfCamp(newCamp())!;
    assert.deepEqual(rs.library!.map((l) => l.list), ["traits", "features", "items", "spells"]);
  });
  await test("GM adds one entry of each type; name and type are kept", () => {
    const camp = newCamp();
    const made = [
      ["traits", { name: "Darkvision", desc: "See in the dark" }],
      ["features", { name: "Second Wind", lvl: 1, desc: "Heal" }],
      ["items", { name: "Rope", qty: 1, weight: 10 }],
      ["spells", { name: "Fire Bolt", level: 0, roll: "1d10" }],
    ] as const;
    for (const [list, v] of made) assert.ok("ok" in C.addContent(camp, list, v, GM), list);
    const all = C.visibleContent(camp);
    assert.deepEqual(all.map((e) => [e.list, e.name]), [["traits", "Darkvision"], ["features", "Second Wind"], ["items", "Rope"], ["spells", "Fire Bolt"]]);
    assert.equal(all[3].values.roll, "1d10");
  });
  await test("only the GM adds, edits or deletes; bad types, missing names and junk are refused", () => {
    const camp = newCamp();
    assert.match((C.addContent(camp, "items", { name: "x" }, P1) as { error: string }).error, /Only the GM/);
    const bad: [unknown, unknown][] = [
      ["hp", { name: "x" }], ["nolist", { name: "x" }], [5, { name: "x" }], [null, null], ["items", null], ["items", "x"],
      ["items", []], ["items", {}], ["items", { name: "   " }],
    ];
    for (const [l, v] of bad) assert.ok("error" in C.addContent(camp, l, v, GM), JSON.stringify([l, v]));
    assert.equal(C.visibleContent(camp).length, 0);
    const ok = C.addContent(camp, "items", { name: "Rope" }, GM) as { entry: { id: string } };
    assert.ok("error" in C.updateContent(camp, ok.entry.id, { name: "Hacked" }, P1));
    assert.ok("error" in C.deleteContent(camp, ok.entry.id, P1));
    assert.equal(C.visibleContent(camp).length, 1);
    assert.equal(C.visibleContent(camp)[0].name, "Rope");
  });
  await test("values are cleaned like a sheet row: unknown fields dropped, numbers kept in range", () => {
    const camp = newCamp();
    const r = C.addContent(camp, "spells", { name: "Zap", level: 99, hacker: "x", __proto__: { a: 1 } }, GM) as { entry: { values: Record<string, unknown> } };
    assert.equal(r.entry.values.level, 9);
    assert.equal("hacker" in r.entry.values, false);
    const big = C.addContent(camp, "items", { name: "Big", notes: "é".repeat(20000) }, GM) as { entry: { values: Record<string, string> } };
    assert.ok(Buffer.byteLength(JSON.stringify(big.entry.values)) <= C.MAX_ENTRY_BYTES); // long text is cut, never stored whole
  });
  await test("edit and delete", () => {
    const camp = newCamp();
    const e = (C.addContent(camp, "items", { name: "Rope", weight: 10 }, GM) as any).entry;
    assert.ok("ok" in C.updateContent(camp, e.id, { name: "Silk rope", weight: 5 }, GM));
    assert.equal(C.visibleContent(camp)[0].name, "Silk rope");
    assert.ok("error" in C.updateContent(camp, e.id, { name: "" }, GM));
    assert.ok("error" in C.updateContent(camp, "ghost", { name: "x" }, GM));
    assert.ok("ok" in C.deleteContent(camp, e.id, GM));
    assert.equal(C.visibleContent(camp).length, 0);
    assert.ok("error" in C.deleteContent(camp, e.id, GM));
  });
  await test("the library holds 500 entries at most; entries of another engine stay hidden", () => {
    const camp = newCamp();
    for (let i = 0; i < 500; i++) assert.ok("ok" in C.addContent(camp, "traits", { name: `t${i}` }, GM));
    assert.match((C.addContent(camp, "traits", { name: "one more" }, GM) as { error: string }).error, /500/);
    camp.engine = "default";
    assert.equal(C.visibleContent(camp).length, 0);
    assert.ok("error" in C.addContent(camp, "traits", { name: "x" }, GM));
  });
  await test("adding to a sheet: the owner and the GM can; another player cannot; the row is a copy", () => {
    const camp = newCamp();
    const sh = sheet(camp, "p1");
    const e = (C.addContent(camp, "items", { name: "Rope", qty: 2, weight: 10 }, GM) as any).entry;
    assert.ok("ok" in C.contentToSheet(camp, e.id, sh.id, P1));
    assert.ok("ok" in C.contentToSheet(camp, e.id, sh.id, GM));
    assert.ok("error" in C.contentToSheet(camp, e.id, sh.id, P2));
    assert.equal(rows(sh, "items").length, 2);
    assert.equal(rows(sh, "items")[0].name, "Rope");
    assert.notEqual(rows(sh, "items")[0].id, rows(sh, "items")[1].id);
    S.changeSheet(camp, sh, { list: "items", row: rows(sh, "items")[0].id, set: "name", value: "Changed" }, P1);
    assert.equal(C.visibleContent(camp)[0].name, "Rope"); // the library entry is untouched
    assert.ok("error" in C.contentToSheet(camp, "ghost", sh.id, GM));
    assert.ok("error" in C.contentToSheet(camp, e.id, "ghost", GM));
  });
  await test("a locked sheet or a full list refuses a player's add", () => {
    const camp = newCamp();
    const sh = sheet(camp, "p1");
    const e = (C.addContent(camp, "traits", { name: "T" }, GM) as any).entry;
    S.lockSheet(sh, "traits", true);
    assert.match((C.contentToSheet(camp, e.id, sh.id, P1) as { error: string }).error, /locked/);
    assert.ok("ok" in C.contentToSheet(camp, e.id, sh.id, GM));
    S.lockSheet(sh, "traits", false);
    for (let i = 0; i < 80; i++) C.contentToSheet(camp, e.id, sh.id, GM);
    assert.ok(rows(sh, "traits").length <= 60);
    assert.ok("error" in C.contentToSheet(camp, e.id, sh.id, P1));
  });

  await test("over sockets: everyone gets the list; players cannot add; adding to a sheet pushes the sheet", async () => {
    const camp = newCamp();
    const sh = sheet(camp, "p1");
    const gm = new FakeSocket("s-gm");
    const p1 = new FakeSocket("s-p1");
    const p2 = new FakeSocket("s-p2");
    const who = (id: string, isGm: boolean) => ({ camp, acc: { id }, isGm, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(gm, who("gm", true));
    registerSheetHandlers(p1, who("p1", false));
    registerSheetHandlers(p2, who("p2", false));
    assert.match((await p1.call("contentAdd", { list: "items", values: { name: "x" } })).error, /Only the GM/);
    const a = await gm.call("contentAdd", { list: "spells", values: { name: "Fire Bolt", level: 0, roll: "1d10" } });
    assert.equal(a.ok, true);
    for (const s of [gm, p1, p2]) assert.equal(s.got.filter((g) => g[0] === "content").at(-1)![1][0].name, "Fire Bolt");
    const hello = await p2.call("sheetsHello");
    assert.equal(hello.content.length, 1);
    p1.got.length = 0;
    assert.equal((await p1.call("contentToSheet", { id: a.id, sheetId: sh.id })).ok, true);
    assert.equal(p1.got.filter((g) => g[0] === "sheet").at(-1)![1].values.spells.length, 1);
    assert.ok("error" in (await p2.call("contentToSheet", { id: a.id, sheetId: sh.id })));
    assert.equal((await gm.call("contentUpdate", { id: a.id, values: { name: "Fire Bolt+", level: 0 } })).ok, true);
    assert.equal(p2.got.filter((g) => g[0] === "content").at(-1)![1][0].name, "Fire Bolt+");
    assert.equal((await gm.call("contentDelete", { id: a.id })).ok, true);
    assert.equal(p2.got.filter((g) => g[0] === "content").at(-1)![1].length, 0);
    for (const b of [undefined, null, "x", {}, { id: 5 }, { list: {}, values: 5 }]) {
      for (const ev of ["contentAdd", "contentUpdate", "contentDelete", "contentToSheet"]) {
        assert.ok("error" in (await gm.call(ev, b)), `${ev} ${JSON.stringify(b)}`);
      }
    }
  });

  await new Promise((r) => setTimeout(r, 700)); // the delayed save has run by now
  console.log(`\n${passed} checks passed`);
  process.chdir(home);
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a leftover temp folder is harmless */
  }
}
main();
