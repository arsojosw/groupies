// Run:  npx tsx content.hidden.selftest.ts      (from the server folder)
// Batch 83: library entries hidden from players, and the "Notes" type.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Campaign } from "./store";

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
const lastContent = (s: FakeSocket) => s.got.filter((g) => g[0] === "content").at(-1)?.[1] as { id: string; name: string; hidden?: boolean }[];

async function main() {
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-hidden-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const S = await import("./sheets");
  const C = await import("./contents");
  const newCamp = () => ({ id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, maps: {} }) as unknown as Campaign;
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };

  await test("items start visible, notes start hidden; the GM can choose when adding", () => {
    const camp = newCamp();
    const item = (C.addContent(camp, "items", { name: "Rope" }, GM) as any).entry;
    const note = (C.addContent(camp, "notes", { name: "Letter", text: "Meet me at dawn" }, GM) as any).entry;
    const shown = (C.addContent(camp, "notes", { name: "Quest", text: "Find the unicorn" }, GM, false) as any).entry;
    const secret = (C.addContent(camp, "items", { name: "Cursed ring" }, GM, true) as any).entry;
    assert.equal(item.hidden, undefined);
    assert.equal(note.hidden, true);
    assert.equal(shown.hidden, undefined);
    assert.equal(secret.hidden, true);
    assert.deepEqual(C.visibleContent(camp, false).map((e) => e.name), ["Rope", "Quest"]);
    assert.equal(C.visibleContent(camp, true).length, 4);
  });
  await test("only the GM can show or hide; showing and hiding again works", () => {
    const camp = newCamp();
    const e = (C.addContent(camp, "notes", { name: "Map legend", text: "X = treasure" }, GM) as any).entry;
    assert.match((C.setContentHidden(camp, e.id, false, P1) as any).error, /Only the GM/);
    assert.ok("ok" in C.setContentHidden(camp, e.id, false, GM));
    assert.equal(C.visibleContent(camp, false).length, 1);
    assert.ok("ok" in C.setContentHidden(camp, e.id, true, GM));
    assert.equal(C.visibleContent(camp, false).length, 0);
    assert.ok("error" in C.setContentHidden(camp, "nope", true, GM));
  });
  await test("a player cannot add a hidden entry to a sheet; notes never go on a sheet", () => {
    const camp = newCamp();
    const r = S.createSheet(camp, "p1");
    const sh = (r as any).sheet;
    const secret = (C.addContent(camp, "items", { name: "Cursed ring" }, GM, true) as any).entry;
    assert.ok("error" in C.contentToSheet(camp, secret.id, sh.id, P1));
    assert.ok("ok" in C.contentToSheet(camp, secret.id, sh.id, GM));
    const note = (C.addContent(camp, "notes", { name: "Letter", text: "Hi" }, GM, false) as any).entry;
    assert.match((C.contentToSheet(camp, note.id, sh.id, GM) as any).error, /Notes/);
  });
  await test("notes stay when the game system changes; items of the old system do not show", () => {
    const camp = newCamp();
    C.addContent(camp, "items", { name: "Rope" }, GM);
    C.addContent(camp, "notes", { name: "Letter", text: "Hi" }, GM, false);
    (camp as any).engine = "basic";
    assert.deepEqual(C.visibleContent(camp, false).map((e) => e.name), ["Letter"]);
  });
  await test("a note needs a title; its text is kept with line breaks", () => {
    const camp = newCamp();
    assert.ok("error" in C.addContent(camp, "notes", { name: " ", text: "x" }, GM));
    const e = (C.addContent(camp, "notes", { name: "Poem", text: "line 1\nline 2" }, GM) as any).entry;
    assert.equal(e.values.text, "line 1\nline 2");
  });
  await test("over sockets: players never receive hidden entries; showing one pushes it to them", async () => {
    const camp = newCamp();
    const gm = new FakeSocket("s-gm");
    const p1 = new FakeSocket("s-p1");
    const who = (id: string, isGm: boolean) => ({ camp, acc: { id }, isGm, postRoll() {}, tokenUpdated() {}, gcAssets() {}, addToken: () => null });
    registerSheetHandlers(gm, who("gm", true));
    registerSheetHandlers(p1, who("p1", false));
    const a = await gm.call("contentAdd", { list: "notes", values: { name: "Secret plan", text: "..." } });
    assert.equal(a.ok, true);
    assert.equal(lastContent(gm).length, 1);
    assert.equal(lastContent(p1).length, 0);
    assert.equal((await p1.call("sheetsHello")).content.length, 0);
    assert.match((await p1.call("contentHidden", { id: a.id, hidden: false })).error, /Only the GM/);
    assert.equal((await gm.call("contentHidden", { id: a.id, hidden: false })).ok, true);
    assert.equal(lastContent(p1)[0].name, "Secret plan");
    assert.equal((await gm.call("contentHidden", { id: a.id, hidden: true })).ok, true);
    assert.equal(lastContent(p1).length, 0);
    assert.equal(lastContent(gm)[0].hidden, true);
  });

  await new Promise((r) => setTimeout(r, 700));
  console.log(`\n${passed} checks passed`);
  process.chdir(home);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* harmless */ }
}
main();
