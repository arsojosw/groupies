// Run:  npx tsx sheets.selftest.ts      (from the server folder)
// It works in a temporary folder, so it never touches your data.json or uploads.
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

type Got = [string, any];
class FakeSocket {
  handlers = new Map<string, (...a: any[]) => void>();
  got: Got[] = [];
  id: string;
  constructor(id: string) {
    this.id = id;
  }
  on(ev: string, cb: (...a: any[]) => void) {
    this.handlers.set(ev, cb);
  }
  emit(ev: string, ...a: unknown[]) {
    this.got.push([ev, a[0]]);
  }
  call(ev: string, payload?: unknown): Promise<any> {
    return new Promise((res) => this.handlers.get(ev)!(payload, res));
  }
  fireNoAck(ev: string, payload?: unknown) {
    this.handlers.get(ev)!(payload);
  }
  events(ev: string) {
    return this.got.filter((g) => g[0] === ev).map((g) => g[1]);
  }
  clear() {
    this.got = [];
  }
}

async function main() {
  // Your real data.json (if there is one) must stay exactly as it is: remember how it looks now
  const realFile = path.join(process.cwd(), "data.json");
  const look = () => (fs.existsSync(realFile) ? `${fs.statSync(realFile).size}:${fs.statSync(realFile).mtimeMs}` : "none");
  const before = look();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-sheets-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const S = await import("./sheets");

  const newCamp = (engine = "dnd5e") =>
    ({ id: "c1", gmId: "gm", memberIds: ["p1", "p2"], engine, sheets: {} }) as unknown as Campaign;
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const P2 = { id: "p2", isGm: false };
  const make = (camp: Campaign, owner: string | null) => {
    const r = S.createSheet(camp, owner);
    if (!("sheet" in r)) throw new Error("createSheet failed: " + (r as { error: string }).error);
    return r.sheet;
  };

  console.log("Engine choice");
  await test("default engine: no sheets, no attribution; dnd5e carries the SRD attribution", () => {
    const camp = newCamp("default");
    assert.equal(S.engineInfo(camp).engine, "default");
    assert.equal(S.engineInfo(camp).attribution, null);
    assert.deepEqual(S.createSheet(camp, null), { error: "Choose a game engine in Settings first" });
    assert.deepEqual(S.setEngine(camp, "dnd5e"), { ok: true });
    assert.match(S.engineInfo(camp).attribution ?? "", /Creative Commons Attribution 4\.0/);
    assert.equal(S.engineInfo(camp).engines.length, 2);
    assert.equal(S.engineInfo(camp).ruleset?.id, "dnd5e");
    assert.equal(S.engineInfo(newCamp("default")).ruleset, null);
    assert.equal(S.engineInfo(camp).bindings.hp, "hp");
    assert.deepEqual(S.engineInfo(newCamp("default")).bindings, {});
  });
  await test("unknown engines are refused; a missing setting means default", () => {
    const camp = newCamp();
    for (const bad of ["pf2e", 5, undefined, null, {}, "__proto__"]) assert.ok("error" in S.setEngine(camp, bad), String(bad));
    assert.equal(camp.engine, "dnd5e");
    camp.engine = undefined;
    assert.equal(S.engineOf(camp), "default");
  });

  console.log("Sheets: create and see");
  await test("create: owner must be at the table, 100 sheets at most", () => {
    const camp = newCamp();
    assert.ok("error" in S.createSheet(camp, "stranger"));
    assert.ok("error" in S.createSheet(camp, 42));
    make(camp, "p1");
    make(camp, null);
    make(camp, "");
    for (let i = 3; i < 100; i++) make(camp, null);
    assert.deepEqual(S.createSheet(camp, null), { error: "A table can have 100 sheets at most" });
  });
  await test("who sees what: GM all, player own only, left player's sheet goes to GM", () => {
    const camp = newCamp();
    const a = make(camp, "p1");
    const b = make(camp, "p2");
    const npc = make(camp, null);
    const ids = (actor: typeof GM) => S.visibleSheets(camp, actor).map((v) => v.id);
    assert.deepEqual(ids(GM), [a.id, b.id, npc.id].sort((x, y) => camp.sheets![x].createdAt - camp.sheets![y].createdAt));
    assert.deepEqual(ids(P1), [a.id]);
    assert.deepEqual(ids(P2), [b.id]);
    camp.memberIds = camp.memberIds.filter((m) => m !== "p1"); // p1 was removed
    assert.deepEqual(ids(P1), []);
    assert.equal(S.viewOf(camp, a)!.ownerId, null);
    assert.ok(ids(GM).includes(a.id));
  });
  await test("sheets of another engine stay saved but are hidden", () => {
    const camp = newCamp();
    const a = make(camp, "p1");
    S.setEngine(camp, "default");
    assert.deepEqual(S.visibleSheets(camp, GM), []);
    assert.ok("error" in S.changeSheet(camp, a, { set: "name", value: "x" }, GM));
    S.setEngine(camp, "dnd5e");
    assert.equal(S.visibleSheets(camp, GM).length, 1);
  });
  await test("view: name, HP, summary line, derived values; old sheets get new defaults", () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    const set = (set: string, value: unknown) => assert.ok("ok" in S.changeSheet(camp, sh, { set, value }, GM));
    set("name", "Aria");
    set("level", 3);
    set("className", "Wizard");
    set("ancestry", "Elf");
    set("dex", 14);
    const v = S.viewOf(camp, sh)!;
    assert.equal(v.name, "Aria");
    assert.equal(v.summary, "Lv 3 · Wizard · Elf · AC 12");
    assert.equal(v.derived.pb, 2);
    assert.equal(typeof v.hpMax, "number");
    sh.values = {}; // a sheet saved before the ruleset had these fields
    const old = S.viewOf(camp, sh)!;
    assert.equal(old.values.level, 1);
    assert.equal(old.summary, "Lv 1 · AC 10");
    assert.ok(Array.isArray(old.values.items));
  });

  console.log("Sheets: changes and permissions");
  await test("owner and GM can change, another player cannot; HP never passes max", () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    assert.ok("ok" in S.changeSheet(camp, sh, { set: "name", value: "Mine" }, P1));
    assert.ok("ok" in S.changeSheet(camp, sh, { set: "name", value: "GM edit" }, GM));
    assert.match((S.changeSheet(camp, sh, { set: "name", value: "no" }, P2) as { error: string }).error, /cannot change/);
    S.changeSheet(camp, sh, { set: "hp", value: 999 }, P1);
    const v = S.viewOf(camp, sh)!;
    assert.equal(v.hp, v.hpMax);
  });
  await test("locks: a field, a list, or everything; the GM is never blocked", () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    assert.ok("ok" in S.lockSheet(sh, "name", true));
    assert.equal((S.changeSheet(camp, sh, { set: "name", value: "x" }, P1) as { error: string }).error, "The GM locked this");
    assert.ok("ok" in S.changeSheet(camp, sh, { set: "level", value: 2 }, P1)); // other fields still open
    assert.ok("ok" in S.changeSheet(camp, sh, { set: "name", value: "gm" }, GM));
    S.lockSheet(sh, "items", true);
    assert.ok("error" in S.changeSheet(camp, sh, { list: "items", add: { name: "Rope" } }, P1));
    assert.ok("ok" in S.changeSheet(camp, sh, { list: "items", add: { name: "Rope" } }, GM));
    S.lockSheet(sh, "name", false);
    S.lockSheet(sh, "items", false);
    assert.ok("ok" in S.changeSheet(camp, sh, { set: "name", value: "free" }, P1));
    S.lockSheet(sh, "*", true);
    assert.ok("error" in S.changeSheet(camp, sh, { set: "level", value: 5 }, P1));
    assert.ok("error" in S.changeSheet(camp, sh, { list: "spells", add: {} }, P1));
    assert.ok("ok" in S.changeSheet(camp, sh, { set: "level", value: 5 }, GM));
    assert.ok("error" in S.lockSheet(sh, "nonsense", true));
    assert.ok("error" in S.lockSheet(sh, 5, true));
    assert.deepEqual(sh.locked, ["*"]);
  });
  await test("change shapes from a browser are checked", () => {
    const good = [
      { set: "name", value: "x" }, { set: "name", value: null }, { list: "items", add: { name: "a" } },
      { list: "items", row: "r1", set: "qty", value: 2 }, { list: "items", row: "r1", remove: true },
    ];
    for (const g of good) assert.ok(S.parseChange(g), JSON.stringify(g));
    const bad = [
      null, undefined, "x", 5, [], {}, { set: 5, value: 1 }, { set: "a" }, { list: "items" }, { list: "items", add: "x" },
      { list: "items", add: [1] }, { list: "items", row: 3, remove: true }, { list: "items", row: "r", remove: false },
      { list: "items", row: "r", set: "qty" }, { list: 5, add: {} },
    ];
    for (const b of bad) assert.equal(S.parseChange(b), null, JSON.stringify(b));
    const camp = newCamp();
    const sh = make(camp, "p1");
    for (const b of bad) assert.ok("error" in S.changeSheet(camp, sh, b, GM), JSON.stringify(b));
    assert.ok("error" in S.changeSheet(camp, sh, { set: "__proto__", value: 1 }, GM));
    assert.ok("error" in S.changeSheet(camp, sh, { list: "items", row: "ghost", remove: true }, GM));
  });
  await test("a sheet cannot grow past its size limit", () => {
    const camp = newCamp();
    const sh = make(camp, null);
    let refused = -1;
    for (let i = 0; i < 80; i++) {
      const r = S.changeSheet(camp, sh, { list: "spells", add: { name: `s${i}`, notes: "é".repeat(8000) } }, GM);
      if ("error" in r) {
        assert.match(r.error, /too large/);
        refused = i;
        break;
      }
    }
    assert.ok(refused > 5 && refused < 40, `refused at ${refused}`);
    assert.ok(Buffer.byteLength(JSON.stringify(sh.values)) <= S.MAX_SHEET_BYTES);
    // removing rows still works at the limit
    const rows = sh.values.spells as Row[];
    assert.ok("ok" in S.changeSheet(camp, sh, { list: "spells", row: rows[0].id, remove: true }, GM));
  });
  await test("assign and delete", () => {
    const camp = newCamp();
    const sh = make(camp, "p1");
    assert.ok("ok" in S.assignSheet(camp, sh, "p2"));
    assert.equal(sh.ownerId, "p2");
    assert.ok("ok" in S.assignSheet(camp, sh, null));
    assert.equal(sh.ownerId, null);
    assert.ok("error" in S.assignSheet(camp, sh, "stranger"));
    assert.ok("error" in S.deleteSheet(camp, "ghost"));
    assert.ok("ok" in S.deleteSheet(camp, sh.id));
    assert.equal(Object.keys(camp.sheets!).length, 0);
  });

  console.log("Socket events (fake connections)");
  await test("a whole session: engine, create, edit, lock, hand over, delete", async () => {
    const camp = newCamp("default");
    const gm = new FakeSocket("s-gm");
    const p1 = new FakeSocket("s-p1");
    const p2 = new FakeSocket("s-p2");
    registerSheetHandlers(gm, { camp, acc: { id: "gm" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(p1, { camp, acc: { id: "p1" }, isGm: false, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(p2, { camp, acc: { id: "p2" }, isGm: false, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    const clearAll = () => [gm, p1, p2].forEach((s) => s.clear());

    const hello = await p1.call("sheetsHello");
    assert.equal(hello.engine, "default");
    assert.deepEqual(hello.sheets, []);

    assert.match((await p1.call("setEngine", { engine: "dnd5e" })).error, /Only the GM/);
    assert.equal(camp.engine, "default");
    assert.ok("error" in (await gm.call("sheetCreate", { ownerId: null }))); // no engine yet

    assert.deepEqual(await gm.call("setEngine", { engine: "dnd5e" }), { ok: true });
    for (const s of [gm, p1, p2]) {
      assert.equal(s.events("engine").at(-1).engine, "dnd5e");
      assert.deepEqual(s.events("sheets").at(-1), []);
    }
    clearAll();

    const made = await gm.call("sheetCreate", { ownerId: "p1" });
    assert.ok(made.ok && made.id);
    assert.equal(gm.events("sheet").length, 1);
    assert.equal(p1.events("sheet").length, 1);
    assert.equal(p2.events("sheet").length, 0); // p2 must never get p1's sheet
    const id = made.id as string;

    assert.deepEqual(await p1.call("sheetChange", { id, change: { set: "name", value: "Aria" } }), { ok: true });
    assert.equal(p1.events("sheet").at(-1).name, "Aria");
    assert.equal(gm.events("sheet").at(-1).name, "Aria");
    assert.equal(p2.events("sheet").length, 0);

    assert.match((await p2.call("sheetChange", { id, change: { set: "name", value: "hax" } })).error, /cannot change/);
    assert.equal(camp.sheets![id].values.name, "Aria");

    await p1.call("sheetChange", { id, change: { set: "hp", value: 999 } });
    const v = p1.events("sheet").at(-1);
    assert.equal(v.hp, v.hpMax);

    assert.match((await p1.call("sheetLock", { id, target: "*", locked: true })).error, /Only the GM/);
    assert.deepEqual(await gm.call("sheetLock", { id, target: "*", locked: true }), { ok: true });
    assert.deepEqual(p1.events("sheet").at(-1).locked, ["*"]);
    assert.equal((await p1.call("sheetChange", { id, change: { set: "name", value: "no" } })).error, "The GM locked this");
    assert.deepEqual(await gm.call("sheetChange", { id, change: { set: "name", value: "Aria B" } }), { ok: true });

    clearAll();
    assert.deepEqual(await gm.call("sheetAssign", { id, ownerId: "p2" }), { ok: true });
    assert.deepEqual(p1.events("sheetRemoved"), [id]); // p1 loses it
    assert.equal(p2.events("sheet").at(-1).id, id); // p2 gets it
    assert.equal(p1.events("sheet").length, 0);

    clearAll();
    assert.deepEqual(await gm.call("sheetDelete", { id }), { ok: true });
    assert.deepEqual(gm.events("sheetRemoved"), [id]);
    assert.deepEqual(p2.events("sheetRemoved"), [id]);
    assert.deepEqual(p1.events("sheetRemoved"), []);
    assert.match((await gm.call("sheetDelete", { id })).error, /no longer exists/);
  });
  await test("setting the engine back to default hides sheets for everyone", async () => {
    const camp = newCamp();
    const gm = new FakeSocket("s2-gm");
    const p1 = new FakeSocket("s2-p1");
    registerSheetHandlers(gm, { camp, acc: { id: "gm" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(p1, { camp, acc: { id: "p1" }, isGm: false, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    await gm.call("sheetCreate", { ownerId: "p1" });
    assert.equal((await p1.call("sheetsHello")).sheets.length, 1);
    await gm.call("setEngine", { engine: "default" });
    assert.deepEqual(p1.events("sheets").at(-1), []);
    assert.deepEqual((await p1.call("sheetsHello")).sheets, []);
    assert.equal(Object.keys(camp.sheets!).length, 1); // still saved
  });
  await test("bad payloads and missing acknowledgements never crash the server", async () => {
    const camp = newCamp();
    const gm = new FakeSocket("s3-gm");
    registerSheetHandlers(gm, { camp, acc: { id: "gm" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    const junk: unknown[] = [undefined, null, 5, "x", [], {}, { id: {} }, { id: "ghost" }, { engine: {} }, { ownerId: { a: 1 } }];
    for (const ev of ["setEngine", "sheetCreate", "sheetChange", "sheetAssign", "sheetLock", "sheetDelete"]) {
      for (const j of junk) {
        const r = await gm.call(ev, j);
        assert.ok(r && typeof r === "object", `${ev} ${JSON.stringify(j)}`);
        gm.fireNoAck(ev, j); // no acknowledgement function at all
      }
    }
    assert.equal(camp.engine, "dnd5e");
    // "create" with a missing owner is a valid request (a GM sheet); nothing else may have got through
    const made = Object.values(camp.sheets!);
    assert.ok(made.length <= 20);
    assert.ok(made.every((s) => s.ownerId === null && s.engine === "dnd5e" && typeof s.values.name === "string"));
  });
  await test("rate limit: a flood of changes is slowed down", async () => {
    const camp = newCamp();
    const gm = new FakeSocket("s4-gm");
    const p1 = new FakeSocket("s4-p1");
    registerSheetHandlers(gm, { camp, acc: { id: "gm" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(p1, { camp, acc: { id: "p1" }, isGm: false, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    const { id } = await gm.call("sheetCreate", { ownerId: "p1" });
    let slowed = 0;
    for (let i = 0; i < 100; i++) {
      const r = await p1.call("sheetChange", { id, change: { set: "name", value: `n${i}` } });
      if (r.error === "Slow down a little") slowed++;
    }
    assert.ok(slowed >= 30 && slowed <= 45, `slowed ${slowed}`);
  });
  await test("a closed connection receives nothing more", async () => {
    const camp = newCamp();
    const gm = new FakeSocket("s5-gm");
    const p1 = new FakeSocket("s5-p1");
    registerSheetHandlers(gm, { camp, acc: { id: "gm" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(p1, { camp, acc: { id: "p1" }, isGm: false, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    p1.handlers.get("disconnect")!();
    p1.clear();
    await gm.call("sheetCreate", { ownerId: "p1" });
    await gm.call("setEngine", { engine: "dnd5e" });
    assert.equal(p1.got.length, 0);
  });
  await test("two tables never see each other's sheets", async () => {
    const campA = newCamp();
    const campB = { ...newCamp(), id: "c2", gmId: "gmB", memberIds: ["pB"] } as unknown as Campaign;
    const gmA = new FakeSocket("s6-a");
    const gmB = new FakeSocket("s6-b");
    registerSheetHandlers(gmA, { camp: campA, acc: { id: "gm" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(gmB, { camp: campB, acc: { id: "gmB" }, isGm: true, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    await gmA.call("sheetCreate", { ownerId: null });
    assert.equal(gmA.events("sheet").length, 1);
    assert.equal(gmB.events("sheet").length, 0);
    await gmA.call("setEngine", { engine: "default" });
    assert.equal(gmB.events("engine").length, 0);
  });

  await new Promise((r) => setTimeout(r, 700)); // the delayed save has run by now
  await test("your real data.json was not touched (the test saved into a temporary folder)", () => {
    assert.equal(look(), before);
    assert.equal(fs.existsSync(path.join(tmp, "data.json")), true);
  });

  console.log(`\n${passed} checks passed${process.exitCode ? ", SOME FAILED" : ""}`);
  setTimeout(() => process.exit(process.exitCode ?? 0), 500); // let the (temporary) save timer finish
}

main();
