// Run:  npx tsx scale.selftest.ts      (from the server folder)
import assert from "node:assert/strict";
import { cleanFt, registerScaleHandlers, scalesOf } from "./scaleHandlers";
import type { Campaign } from "./store";
let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.log(`  FAIL ${name}\n       ${(e as Error).message}`); process.exitCode = 1; }
}
class FakeSocket {
  handlers = new Map<string, (...a: any[]) => void>();
  on(ev: string, cb: (...a: any[]) => void) { this.handlers.set(ev, cb); }
  call(ev: string, payload?: unknown): Promise<any> {
    return new Promise((res) => (payload === undefined ? this.handlers.get(ev)!(res) : this.handlers.get(ev)!(payload, res)));
  }
}
const camp = () => ({ maps: { m1: { id: "m1" }, m2: { id: "m2" } } }) as unknown as Campaign;
async function main() {
  await test("cleanFt: 1 to 100, one decimal, empty clears, rubbish is refused", () => {
    assert.equal(cleanFt(5), 5);
    assert.equal(cleanFt("2.55"), 2.6);
    assert.equal(cleanFt(100), 100);
    assert.equal(cleanFt(""), null);
    assert.equal(cleanFt(null), null);
    for (const bad of [0, 0.5, 101, -3, "abc", NaN, Infinity]) assert.equal(cleanFt(bad), undefined, String(bad));
  });
  await test("the GM sets a scale per map; everybody is told; players can ask but not set", async () => {
    const c = camp();
    const sent: [string, unknown][] = [];
    let changed = 0, saves = 0;
    const base = { camp: c, save: () => saves++, broadcast: (e: string, p: unknown) => sent.push([e, p]), changed: () => changed++ };
    const gm = new FakeSocket(), pl = new FakeSocket();
    registerScaleHandlers(gm, { ...base, isGm: true });
    registerScaleHandlers(pl, { ...base, isGm: false });
    assert.deepEqual(await pl.call("scaleHello"), { scales: {}, def: 5 });
    assert.ok((await gm.call("setScale", { mapId: "m2", ft: 10 })).ok);
    assert.deepEqual(scalesOf(c), { m2: 10 });
    assert.deepEqual(sent, [["scales", { scales: { m2: 10 }, def: 5 }]]);
    assert.equal(changed, 1);
    assert.equal(saves, 1);
    assert.deepEqual(await pl.call("scaleHello"), { scales: { m2: 10 }, def: 5 });
    assert.ok((await pl.call("setScale", { mapId: "m1", ft: 3 })).error);
    assert.deepEqual(scalesOf(c), { m2: 10 });
  });
  await test("clearing goes back to the default; unknown map and bad numbers are refused", async () => {
    const c = camp();
    const gm = new FakeSocket();
    registerScaleHandlers(gm, { camp: c, isGm: true, save() {}, broadcast() {}, changed() {} });
    await gm.call("setScale", { mapId: "m1", ft: 7.5 });
    assert.deepEqual(scalesOf(c), { m1: 7.5 });
    assert.ok((await gm.call("setScale", { mapId: "m1", ft: null })).ok);
    assert.deepEqual(scalesOf(c), {});
    assert.ok((await gm.call("setScale", { mapId: "ghost", ft: 5 })).error);
    assert.ok((await gm.call("setScale", { mapId: "m1", ft: 500 })).error);
    assert.ok((await gm.call("setScale", { mapId: "m1", ft: "x" })).error);
    assert.deepEqual(scalesOf(c), {});
  });
  console.log(`\n${passed} checks passed`);
}
main();
