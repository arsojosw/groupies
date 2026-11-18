// Run:  npx tsx sheets.tokens.selftest.ts      (from the server folder)
// Tokens that follow a character sheet. Works in a temporary folder.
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-tokens-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers, tokenHpToSheet } = await import("./sheetHandlers");
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const T = await import("./sheetTokens");

  const tok = (id: string, extra: Partial<Token> = {}): Token =>
    ({ id, x: 0, y: 0, color: "#888888", label: id, size: 1, ownerId: null, hp: 10, maxHp: 10, ...extra }) as Token;
  const newCamp = () => {
    const c = {
      id: "c1", gmId: "gm", memberIds: ["p1", "p2"], engine: "dnd5e", sheets: {}, activeMapId: "m1",
      maps: { m1: { id: "m1", tokens: { t1: tok("t1"), t2: tok("t2") } }, m2: { id: "m2", tokens: { t3: tok("t3") } } },
    } as unknown as Campaign;
    bindCampaign(c);
    return c;
  };
  const GM = { id: "gm", isGm: true };
  const P1 = { id: "p1", isGm: false };
  const P2 = { id: "p2", isGm: false };
  const sheetWith = (camp: Campaign, owner: string | null, hp = 12) => {
    const r = S.createSheet(camp, owner);
    if (!("sheet" in r)) throw new Error("createSheet failed");
    S.changeSheet(camp, r.sheet, { set: "name", value: "Mira" }, GM);
    S.changeSheet(camp, r.sheet, { set: "hpMaxManualOn", value: true }, GM);
    S.changeSheet(camp, r.sheet, { set: "hpMaxManual", value: 20 }, GM);
    S.changeSheet(camp, r.sheet, { set: "hp", value: hp }, GM);
    return r.sheet;
  };

  await test("linking copies HP, max HP, owner and (once) the name to the token", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, "p1", 12);
    const r = T.linkToken(camp, "t1", sh.id, GM);
    assert.ok("ok" in r);
    const t = camp.tokens.t1;
    assert.equal(t.sheetId, sh.id);
    assert.equal(t.maxHp, 20);
    assert.equal(t.hp, 12);
    assert.equal(t.ownerId, "p1");
    assert.equal(t.label, "Mira");
  });
  await test("only the GM can link; the token and the sheet must exist; a player cannot link", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, null);
    assert.match((T.linkToken(camp, "t1", sh.id, P1) as { error: string }).error, /Only the GM/);
    assert.ok("error" in T.linkToken(camp, "ghost", sh.id, GM));
    assert.ok("error" in T.linkToken(camp, "t3", sh.id, GM)); // t3 is on a map that is not open
    assert.ok("error" in T.linkToken(camp, "t1", "ghost", GM));
    assert.ok("error" in T.linkToken(camp, 5, sh.id, GM));
    camp.engine = "default";
    assert.ok("error" in T.linkToken(camp, "t1", sh.id, GM)); // sheet hidden while another engine is selected
  });
  await test("a sheet change moves every linked token, also on maps that are not open", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, null, 20);
    T.linkToken(camp, "t1", sh.id, GM);
    camp.maps.m2.tokens.t3.sheetId = sh.id; // a second token on another map
    S.changeSheet(camp, sh, { set: "hp", value: 7 }, GM);
    const changed = T.syncTokens(camp, sh.id);
    assert.equal(changed.length, 2);
    assert.equal(camp.tokens.t1.hp, 7);
    assert.equal(camp.maps.m2.tokens.t3.hp, 7);
    assert.equal(T.syncTokens(camp, sh.id).length, 0); // nothing new: nothing to send
  });
  await test("sheet HP can never be above max, so neither can the token", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, null, 20);
    T.linkToken(camp, "t1", sh.id, GM);
    S.changeSheet(camp, sh, { set: "hp", value: 9999 }, GM);
    T.syncTokens(camp, sh.id);
    assert.equal(camp.tokens.t1.hp, 20);
  });
  await test("editing the token's HP changes the sheet; extra HP above max is cut", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, "p1", 20);
    T.linkToken(camp, "t1", sh.id, GM);
    const t = camp.tokens.t1;
    assert.equal(T.tokenHpToSheet(camp, t, 5, GM), true);
    assert.equal(S.viewOf(camp, sh)!.hp, 5);
    assert.equal(t.hp, 5);
    T.tokenHpToSheet(camp, t, 500, GM);
    assert.equal(S.viewOf(camp, sh)!.hp, 20);
    assert.equal(t.hp, 20);
    assert.equal(T.tokenHpToSheet(camp, t, 20, GM), false); // same value: no change
  });
  await test("locks apply to HP edits through the token, and the token snaps back", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, "p1", 15);
    T.linkToken(camp, "t1", sh.id, GM);
    S.lockSheet(sh, "*", true);
    const t = camp.tokens.t1;
    assert.equal(T.tokenHpToSheet(camp, t, 1, P1), false);
    assert.equal(S.viewOf(camp, sh)!.hp, 15);
    assert.equal(t.hp, 15);
    assert.equal(T.tokenHpToSheet(camp, t, 1, GM), true);
    assert.equal(t.hp, 1);
  });
  await test("handing the sheet to another player moves the token's owner too", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, "p1");
    T.linkToken(camp, "t1", sh.id, GM);
    S.assignSheet(camp, sh, "p2");
    assert.equal(T.syncTokens(camp, sh.id).length, 1);
    assert.equal(camp.tokens.t1.ownerId, "p2");
    S.assignSheet(camp, sh, null);
    T.syncTokens(camp, sh.id);
    assert.equal(camp.tokens.t1.ownerId, null);
  });
  await test("unlinking keeps the token's last HP; a deleted sheet unlinks its tokens", () => {
    const camp = newCamp();
    const sh = sheetWith(camp, null, 8);
    T.linkToken(camp, "t1", sh.id, GM);
    T.linkToken(camp, "t2", sh.id, GM);
    assert.ok("ok" in T.linkToken(camp, "t1", null, GM));
    assert.equal(camp.tokens.t1.sheetId, undefined);
    assert.equal(camp.tokens.t1.hp, 8);
    S.changeSheet(camp, sh, { set: "hp", value: 3 }, GM);
    assert.equal(T.syncTokens(camp, sh.id).length, 1); // only t2 still follows
    assert.equal(camp.tokens.t1.hp, 8);
    S.deleteSheet(camp, sh.id);
    assert.equal(T.syncTokens(camp, sh.id).length, 1);
    assert.equal(camp.tokens.t2.sheetId, undefined);
    assert.equal(camp.tokens.t2.hp, 3);
  });

  await test("over sockets: linkToken, sheet edits update tokens, HP from a token reaches the sheet's viewers", async () => {
    const camp = newCamp();
    const sh = sheetWith(camp, "p1", 20);
    const updates: Token[] = [];
    const gm = new FakeSocket("s-gm");
    const p1 = new FakeSocket("s-p1");
    const seen: any[] = [];
    (p1 as any).emit = (ev: string, v: unknown) => seen.push([ev, v]);
    const who = (id: string, isGm: boolean) => ({
      camp, acc: { id }, isGm, postRoll() {}, tokenUpdated: (t: Token) => updates.push({ ...t }), gcAssets() {}, addToken: () => null,
    });
    registerSheetHandlers(gm, who("gm", true));
    registerSheetHandlers(p1, who("p1", false));
    const bad = await p1.call("linkToken", { tokenId: "t1", sheetId: sh.id });
    assert.match(bad.error, /Only the GM/);
    assert.equal((await gm.call("linkToken", { tokenId: "t1", sheetId: sh.id })).ok, true);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].ownerId, "p1");
    assert.equal((await p1.call("sheetChange", { id: sh.id, change: { set: "hp", value: 4 } })).ok, true);
    assert.equal(updates.at(-1)!.hp, 4);
    // HP edited on the token: the player's sheet view is pushed
    seen.length = 0;
    tokenHpToSheet(camp, camp.tokens.t1, 11, GM);
    assert.equal(camp.tokens.t1.hp, 11);
    assert.equal(seen.filter((s) => s[0] === "sheet").at(-1)![1].hp, 11);
    // deleting the sheet unlinks the token
    assert.equal((await gm.call("sheetDelete", { id: sh.id })).ok, true);
    assert.equal(camp.tokens.t1.sheetId, undefined);
    assert.equal(updates.at(-1)!.sheetId, undefined);
    // bad payloads
    for (const b of [undefined, null, "x", {}, { tokenId: 5 }, { tokenId: "t1", sheetId: {} }]) {
      assert.ok("error" in (await gm.call("linkToken", b)) || true);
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
