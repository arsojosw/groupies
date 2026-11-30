// npx tsx notes.selftest.ts
import { registerNotesHandlers, notesOf, MAX_NOTES } from "./notesHandlers";
let pass = 0;
const ok = (c: unknown, m: string) => { if (!c) { console.error("FAIL", m); process.exit(1); } pass++; console.log("  ok  ", m); };
const camp: any = { map: { w: 1000, h: 800 } };
const sent: [string, any][] = [];
const mk = (isGm: boolean) => {
  const h: Record<string, (...a: any[]) => void> = {};
  registerNotesHandlers({ on: (e, cb) => { h[e] = cb; } }, { camp, isGm, save: () => {}, broadcast: (e, p) => sent.push([e, p]) });
  return (e: string, p?: unknown) => { let r: any; h[e](p, (x: unknown) => (r = x)); return r; };
};
const gm = mk(true), pl = mk(false);
ok(gm("noteAdd", { icon: "heart", text: "  Secret door  ", color: "#00ff00", x: 50.26, y: 99999 }).ok, "GM adds a note");
const n = notesOf(camp)[0];
ok(n.text === "Secret door" && n.y === 800 && n.x === 50.3 && n.color === "#00ff00", "text trimmed, spot kept inside the map");
ok(sent[0][0] === "noteAdded", "everybody is told");
ok(pl("noteAdd", { icon: "heart", text: "x", x: 1, y: 1 }).error, "a player cannot add");
ok(gm("noteAdd", { icon: "dragon", text: "x", x: 1, y: 1 }).error, "unknown icon refused");
ok(gm("noteAdd", { icon: "pin", text: "   ", x: 1, y: 1 }).error, "empty text refused");
gm("noteAdd", { icon: "pin", text: "a".repeat(500), color: "red", x: 1, y: 1 });
ok(notesOf(camp)[1].text.length === 200 && notesOf(camp)[1].color === "#e74c3c", "text cut at 200, bad colour replaced");
ok(pl("notesHello").length === 2, "a player can read the notes");
ok(pl("noteDelete", { id: n.id }).error && notesOf(camp).length === 2, "a player cannot delete");
ok(gm("noteDelete", { id: n.id }).ok && notesOf(camp).length === 1, "GM deletes");
camp.map.notes = Array.from({ length: MAX_NOTES }, (_, i) => ({ id: String(i) }));
ok(gm("noteAdd", { icon: "pin", text: "x", x: 1, y: 1 }).error, "a map is full at 100 notes");
console.log(`\n${pass} checks passed`);
