// Run:  npx tsx sheets.rollimg.selftest.ts      (from the server folder)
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
class FakeSocket {
  handlers = new Map<string, (...a: any[]) => void>();
  constructor(public id: string) {}
  on(ev: string, cb: (...a: any[]) => void) { this.handlers.set(ev, cb); }
  emit() {}
  call(ev: string, payload?: unknown): Promise<any> { return new Promise((res) => this.handlers.get(ev)!(payload, res)); }
}
async function main() {
  const home = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vtt-rollimg-test-"));
  process.chdir(tmp);
  const { registerSheetHandlers } = await import("./sheetHandlers");
  const { bindCampaign } = await import("./store");
  const S = await import("./sheets");
  const T = await import("./sheetTokens");
  const tok = (id: string, extra: Partial<Token>) => ({ id, x: 0, y: 0, color: "#888", label: id, size: 1, ownerId: null, hp: 1, maxHp: 1, ...extra }) as Token;
  const setup = () => {
    const camp = { id: "c1", gmId: "gm", memberIds: ["p1"], engine: "dnd5e", sheets: {}, library: [], activeMapId: "m1",
      maps: { m1: { id: "m1", tokens: {} as Record<string, Token> }, m2: { id: "m2", tokens: {} as Record<string, Token> } } } as unknown as Campaign;
    bindCampaign(camp);
    const r = S.createSheet(camp, "p1");
    if (!("sheet" in r)) throw new Error("x");
    const posted: any[] = [];
    const sock = new FakeSocket("p1");
    registerSheetHandlers(sock as any, { camp, acc: { id: "p1" }, isGm: false, postRoll: (_to: any, roll: any) => posted.push(roll),
      tokenUpdated() {}, gcAssets() {}, addToken: () => null } as any);
    return { camp, sheet: r.sheet, sock, posted };
  };
  await test("token picture first (open map before others), then the sheet's portrait, else none", () => {
    const { camp, sheet } = setup();
    assert.equal(T.rollerImage(camp, sheet), undefined);
    S.setPortrait(camp, sheet, "/uploads/c1/portrait.png");
    assert.equal(T.rollerImage(camp, sheet), "/uploads/c1/portrait.png");
    camp.maps.m2.tokens.b = tok("b", { sheetId: sheet.id, image: "/uploads/c1/other-map.png" });
    assert.equal(T.rollerImage(camp, sheet), "/uploads/c1/other-map.png");
    camp.maps.m1.tokens.a = tok("a", { sheetId: sheet.id, image: "/uploads/c1/token.png" });
    assert.equal(T.rollerImage(camp, sheet), "/uploads/c1/token.png");
    camp.maps.m1.tokens.a.image = undefined; // a token without a picture is skipped
    assert.equal(T.rollerImage(camp, sheet), "/uploads/c1/other-map.png");
  });
  await test("a sheet roll carries the picture to the chat; without any picture nothing is added", async () => {
    const { camp, sheet, sock, posted } = setup();
    assert.ok((await sock.call("sheetRoll", { id: sheet.id, roll: { roll: "initiative" } })).ok);
    assert.equal(posted[0].img, undefined);
    camp.maps.m1.tokens.a = tok("a", { sheetId: sheet.id, image: "/uploads/c1/token.png" });
    assert.ok((await sock.call("sheetRoll", { id: sheet.id, roll: { roll: "initiative" } })).ok);
    assert.equal(posted[1].img, "/uploads/c1/token.png");
    assert.equal(typeof posted[1].total, "number");
  });
  await new Promise((r) => setTimeout(r, 700));
  process.chdir(home);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows */ }
  console.log(`\n${passed} checks passed`);
}
main();
