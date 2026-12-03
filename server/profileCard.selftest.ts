// Run:  npx tsx profileCard.selftest.ts      (from the server folder)
// Batch 85: the profile card of a character sheet.
import assert from "node:assert/strict";
import type { Campaign } from "./store";
import { createSheet, changeSheet } from "./sheets";
import { cardOf, registerProfileCardHandlers } from "./profileCard";

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.log(`  FAIL ${name}\n       ${(e as Error).message}`); process.exitCode = 1; }
}
const newCamp = () => ({ id: "c1", gmId: "gm", memberIds: ["p1", "p2"], engine: "dnd5e", sheets: {}, maps: {}, tokens: {} }) as unknown as Campaign;
const GM = { id: "gm", isGm: true }, P1 = { id: "p1", isGm: false }, P2 = { id: "p2", isGm: false };
const set = (camp: Campaign, id: string, field: string, value: unknown) => {
  const r = changeSheet(camp, (camp as any).sheets[id], { set: field, value }, GM);
  assert.ok(!("error" in r), JSON.stringify(r));
};

test("D&D 5e card: name, level, class, HP, six scores with modifiers", () => {
  const camp = newCamp();
  const sh = (createSheet(camp, "p1") as any).sheet;
  set(camp, sh.id, "name", "Istone Old Guard"); set(camp, sh.id, "level", 4); set(camp, sh.id, "className", "Fighter");
  set(camp, sh.id, "subclass", "Champion"); set(camp, sh.id, "str", 15); set(camp, sh.id, "int", 8);
  const r = cardOf(camp, sh.id, P1, "Asta", false) as any;
  assert.equal(r.card.name, "Istone Old Guard");
  assert.equal(r.card.level, 4);
  assert.equal(r.card.className, "Fighter");
  assert.equal(r.card.subclass, "Champion");
  assert.equal(r.card.abilities.length, 6);
  assert.deepEqual(r.card.abilities[0], { abbr: "STR", name: "Strength", score: 15, mod: "+2" });
  assert.equal(r.card.abilities[3].mod, "−1");
  assert.equal(typeof r.card.hpMax, "number");
  assert.equal(r.card.imageFrom, "none");
  assert.equal(r.card.creature, false);
});
test("backstory: the GM can show it in place of the stats; a player cannot; empty = the stats", () => {
  const camp = newCamp();
  const sh = (createSheet(camp, null) as any).sheet;
  assert.equal((cardOf(camp, sh.id, GM, "GM", true, true) as any).card.backstory, undefined); // empty
  set(camp, sh.id, "backstory", "Born under a silver moon.\nGuards the forest.");
  assert.equal((cardOf(camp, sh.id, GM, "GM", true, true) as any).card.backstory, "Born under a silver moon.\nGuards the forest.");
  assert.equal((cardOf(camp, sh.id, GM, "GM", true, false) as any).card.backstory, undefined);
  const mine = (createSheet(camp, "p1") as any).sheet;
  set(camp, mine.id, "backstory", "Secret past");
  assert.equal((cardOf(camp, mine.id, P1, "Asta", true, true) as any).card.backstory, undefined);
});
test("a sheet no player plays is a creature card", () => {
  const camp = newCamp();
  const sh = (createSheet(camp, null) as any).sheet;
  assert.equal((cardOf(camp, sh.id, GM, "GM", true) as any).card.creature, true);
});
test("picture: the sheet's portrait first, else a token that follows the sheet", () => {
  const camp = newCamp();
  const sh = (createSheet(camp, "p1") as any).sheet;
  (camp as any).tokens = { t1: { id: "t1", sheetId: sh.id, image: "/uploads/c1/tok.png" } };
  assert.equal((cardOf(camp, sh.id, P1, "Asta", false) as any).card.imageFrom, "token");
  (camp as any).sheets[sh.id].values.portrait = "/uploads/c1/face.png"; // set by the upload in the real app
  const c = (cardOf(camp, sh.id, P1, "Asta", false) as any).card;
  assert.equal(c.imageFrom, "sheet");
  assert.equal(c.image, "/uploads/c1/face.png");
});
test("a player can only show their own sheet; the GM any", () => {
  const camp = newCamp();
  const sh = (createSheet(camp, "p1") as any).sheet;
  assert.ok("error" in cardOf(camp, sh.id, P2, "Bo", false));
  assert.ok("ok" in cardOf(camp, sh.id, GM, "GM", false));
  assert.ok("error" in cardOf(camp, "nope", GM, "GM", false));
});
test("over a socket: broadcast goes to everyone and the chat; private does not", () => {
  const camp = newCamp();
  const sh = (createSheet(camp, "p1") as any).sheet;
  const sent: string[] = [], chat: string[] = [];
  const handlers: Record<string, (...a: any[]) => void> = {};
  registerProfileCardHandlers({ on: (ev, cb) => (handlers[ev] = cb) }, {
    camp, acc: { id: "p1", name: "Asta" }, isGm: false,
    toAll: (ev) => sent.push(ev), postAction: (t) => chat.push(t),
  });
  let got: any;
  handlers.profileCard({ sheetId: sh.id, broadcast: false }, (r: unknown) => (got = r));
  assert.ok(got.ok); assert.equal(sent.length, 0); assert.equal(chat.length, 0);
  handlers.profileCard({ sheetId: sh.id, broadcast: true }, (r: unknown) => (got = r));
  assert.ok(got.ok && got.card.shared); assert.deepEqual(sent, ["profileCard"]); assert.match(chat[0], /^Asta shows the profile card of /);
  for (let i = 0; i < 6; i++) handlers.profileCard({ sheetId: sh.id }, (r: unknown) => (got = r));
  assert.match(got.error, /Too many/);
});
console.log(`\n${passed} checks passed`);
