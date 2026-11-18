// Run:  npx tsx sheets.portrait.selftest.ts      (from the server folder)
// The sheet's portrait and "create a token from a sheet". Works in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Campaign, Token } from "./store";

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
  constructor(public id: string) {}
  on(ev: string, cb: (...a: any[]) => void) { this.handlers.set(ev, cb); }
  emit() {}
  call(ev: string, payload?: unknown): Promise<any> {
    return new Promise((res) => this.handlers.get(ev)!(payload, res));
  }
}

async function main() {
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-portrait-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");

  let gcs = 0;
  const updates: Token[] = [];
  const newCamp = () => {
    const c = {
      id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, activeMapId: "m1",
      maps: { m1: { id: "m1", tokens: {} } },
    } as unknown as Campaign;
    (c as any).tokens = (c as any).maps.m1.tokens;
    bindCampaign(c);
    return c;
  };
  const wire = (camp: Campaign, id: string, isGm: boolean) => {
    const s = new FakeSocket(id);
    registerSheetHandlers(s as any, {
      camp, acc: { id }, isGm, postRoll() {}, tokenUpdated: (t: Token) => updates.push({ ...t }),
      gcAssets: () => { gcs++; },
      addToken: (raw: Partial<Token>) => {
        const t = { id: "tk" + Object.keys(camp.tokens).length, x: 0, y: 0, color: "#888", ownerId: null, hp: 1, maxHp: 1, label: "", size: 1, ...raw } as Token;
        camp.tokens[t.id] = t;
        return t;
      },
    } as any);
    return s;
  };
  const GM = { id: "gm", isGm: true };
  const mk = (camp: Campaign, owner: string | null) => {
    const r = S.createSheet(camp, owner);
    if (!("sheet" in r)) throw new Error("createSheet failed");
    return r.sheet;
  };

  await test("only the server can set the portrait: sheetChange refuses it, setPortrait works", async () => {
    const camp = newCamp();
    const sh = mk(camp, "p1");
    const gm = wire(camp, "gm", true);
    const p1 = wire(camp, "p1", false);
    assert.ok("error" in (await gm.call("sheetChange", { id: sh.id, change: { set: "portrait", value: "/uploads/x.png" } })));
    assert.ok("error" in (await p1.call("sheetChange", { id: sh.id, change: { set: "portrait", value: "/uploads/x.png" } })));
    assert.equal(S.portraitOf(camp, sh), "");
    assert.ok("ok" in S.setPortrait(camp, sh, "/uploads/c1/a.png"));
    assert.equal(S.portraitOf(camp, sh), "/uploads/c1/a.png");
  });
  await test("GM creates a token from a sheet: name, picture, HP, owner follow the sheet", async () => {
    const camp = newCamp();
    const sh = mk(camp, "p1");
    S.changeSheet(camp, sh, { set: "name", value: "Mira" }, GM);
    S.changeSheet(camp, sh, { set: "hpMaxManualOn", value: true }, GM);
    S.changeSheet(camp, sh, { set: "hpMaxManual", value: 20 }, GM);
    S.changeSheet(camp, sh, { set: "hp", value: 15 }, GM);
    S.setPortrait(camp, sh, "/uploads/c1/a.png");
    const gm = wire(camp, "gm", true);
    const r = await gm.call("sheetToken", { id: sh.id });
    assert.ok(r.ok && r.tokenId, JSON.stringify(r));
    const t = camp.tokens[r.tokenId];
    assert.equal(t.sheetId, sh.id);
    assert.equal(t.label, "Mira");
    assert.equal(t.image, "/uploads/c1/a.png");
    assert.equal(t.hp, 15);
    assert.equal(t.maxHp, 20);
    assert.equal(t.ownerId, "p1");
    assert.ok(updates.length >= 1);
  });
  await test("a second token for the same sheet on this map is refused; players cannot create", async () => {
    const camp = newCamp();
    const sh = mk(camp, "p1");
    const gm = wire(camp, "gm", true);
    const p1 = wire(camp, "p1", false);
    assert.ok("error" in (await p1.call("sheetToken", { id: sh.id })));
    assert.ok((await gm.call("sheetToken", { id: sh.id })).ok);
    assert.ok("error" in (await gm.call("sheetToken", { id: sh.id })));
    assert.ok("error" in (await gm.call("sheetToken", { id: "ghost" })));
  });
  await test("clearing the portrait is GM only and lets the file be cleaned up", async () => {
    const camp = newCamp();
    const sh = mk(camp, "p1");
    S.setPortrait(camp, sh, "/uploads/c1/a.png");
    const before = gcs;
    const p1 = wire(camp, "p1", false);
    const gm = wire(camp, "gm", true);
    assert.ok("error" in (await p1.call("sheetPortraitClear", { id: sh.id })));
    assert.equal(S.portraitOf(camp, sh), "/uploads/c1/a.png");
    assert.ok((await gm.call("sheetPortraitClear", { id: sh.id })).ok);
    assert.equal(S.portraitOf(camp, sh), "");
    assert.ok(gcs > before);
  });

  await new Promise((r) => setTimeout(r, 700));
  process.chdir(home);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows may still hold the folder */ }
  console.log(`\n${passed} checks passed`);
}
main();
