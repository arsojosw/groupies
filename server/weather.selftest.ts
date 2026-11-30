// Run:  npx tsx weather.selftest.ts      (from the server folder)
import assert from "node:assert/strict";
import { cleanWeather, registerWeatherHandlers, weatherOf } from "./weatherHandlers";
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
const camp = () => ({ map: { id: "m1" } }) as unknown as Campaign;

async function main() {
  await test("cleanWeather accepts known kinds and levels, repairs everything else", () => {
    assert.deepEqual(cleanWeather({ kind: "rain", level: 3 }), { kind: "rain", level: 3 });
    assert.deepEqual(cleanWeather({ kind: "lava", level: 9 }), { kind: "none", level: 2 });
    assert.deepEqual(cleanWeather(null), { kind: "none", level: 2 });
    assert.deepEqual(cleanWeather({ kind: "snow", level: "1" }), { kind: "snow", level: 1 });
    assert.deepEqual(cleanWeather("rain"), { kind: "none", level: 2 });
  });
  await test("the GM sets it: saved on the map, sent to everybody; anyone can ask", async () => {
    const c = camp();
    const sent: [string, unknown][] = [];
    let saves = 0;
    const gm = new FakeSocket();
    const pl = new FakeSocket();
    registerWeatherHandlers(gm, { camp: c, isGm: true, save: () => saves++, broadcast: (e, p) => sent.push([e, p]) });
    registerWeatherHandlers(pl, { camp: c, isGm: false, save: () => saves++, broadcast: (e, p) => sent.push([e, p]) });
    assert.deepEqual(await pl.call("weatherHello"), { kind: "none", level: 2, canTint: false }); // canTint: batch 43 (GM on a paid tier)
    assert.ok((await gm.call("setWeather", { kind: "snow", level: 3 })).ok);
    assert.deepEqual(weatherOf(c), { kind: "snow", level: 3 });
    assert.deepEqual(sent, [["weather", { kind: "snow", level: 3 }]]);
    assert.equal(saves, 1);
    assert.deepEqual(await pl.call("weatherHello"), { kind: "snow", level: 3, canTint: false });
  });
  await test("a player cannot set it; None clears it from the map", async () => {
    const c = camp();
    const gm = new FakeSocket();
    const pl = new FakeSocket();
    const ctx = { camp: c, save() {}, broadcast() {} };
    registerWeatherHandlers(gm, { ...ctx, isGm: true });
    registerWeatherHandlers(pl, { ...ctx, isGm: false });
    assert.ok((await pl.call("setWeather", { kind: "rain", level: 1 })).error);
    assert.equal((c.map as any).weather, undefined);
    await gm.call("setWeather", { kind: "rain", level: 1 });
    await gm.call("setWeather", { kind: "none" });
    assert.equal((c.map as any).weather, undefined);
    assert.equal(weatherOf(c).kind, "none");
  });
  await test("flooding is limited", async () => {
    const gm = new FakeSocket();
    registerWeatherHandlers(gm, { camp: camp(), isGm: true, save() {}, broadcast() {} });
    let refused = 0;
    for (let i = 0; i < 40; i++) if ((await gm.call("setWeather", { kind: "rain" })).error) refused++;
    assert.ok(refused >= 5);
  });
  console.log(`\n${passed} checks passed`);
}
main();
