// Batch 51: spell slots as tick boxes, Pact Magic slots, and casting spells (spends a slot, tells the chat).
//   node apply_batch51.cjs <server index.ts> <server rulesets/dnd5e.ts>
// Checks first; if a spot is missing NOTHING is written. Keeps line endings; writes .bak copies.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const count = (s, sub) => s.split(sub).length - 1;
function load(p) {
  if (!p || !fs.existsSync(p)) fail("usage: node apply_batch51.cjs <server index.ts> <server rulesets/dnd5e.ts>.");
  const s = fs.readFileSync(p, "utf8");
  return { p, s, nl: s.includes("\r\n") ? "\r\n" : "\n" };
}
function rep(f, label, a, b) {
  const A = a.replace(/\n/g, f.nl);
  const c = count(f.s, A);
  if (c !== 1) fail(`${f.p}: could not find '${label}' exactly once (found ${c}).`);
  f.s = f.s.split(A).join(b.replace(/\n/g, f.nl));
}
const [index, rules] = process.argv.slice(2).map(load);
if (!rules) fail("usage: node apply_batch51.cjs <server index.ts> <server rulesets/dnd5e.ts>.");
if (count(index.s, "registerCastHandlers") > 0 || count(rules.s, "pact_slots_max") > 0) fail("batch 51 is already in.");

// ---------- index.ts: the "sheetCast" event ----------
rep(index, "import sheetHandlers", `import { registerSheetHandlers, tokenHpToSheet, notifySheet } from "./sheetHandlers";`,
  `import { registerSheetHandlers, tokenHpToSheet, notifySheet } from "./sheetHandlers";\nimport { registerCastHandlers } from "./castSpell";`);
rep(index, "registerSheetHandlers", `  registerSheetHandlers(socket, {`,
  `  registerCastHandlers(socket, {
    camp: baseOf(camp), acc, isGm, save, changed: (id) => notifySheet(baseOf(camp), id),
    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),
    whisperGm: (text) => postMsg(camp, acc, { to: [baseOf(camp).gmId], kind: "action", text }),
  });
  registerSheetHandlers(socket, {`);

// ---------- rulesets/dnd5e.ts: Pact Magic slots (Warlock), and a shorter title for the slots ----------
rep(rules, "spell slot fields", `  derived.push({ id: \`slots\${n}_left\`, label: \`Level \${n} left\`, formula: \`max(0, @slots\${n}_max - @slots\${n}_used)\` });
}`, `  derived.push({ id: \`slots\${n}_left\`, label: \`Level \${n} left\`, formula: \`max(0, @slots\${n}_max - @slots\${n}_used)\` });
}
// Pact Magic (Warlock): a few slots, all of one level, back on a short rest; kept apart from the other slots
fields.push(
  { id: "pact_slots_max", type: "number", label: "Pact Magic slots", default: 0, min: 0, max: 4 },
  { id: "pact_slots_used", type: "number", label: "Pact Magic used", default: 0, min: 0, max: 4, maxFormula: "@pact_slots_max" },
  { id: "pact_level", type: "number", label: "Pact slot level", default: 1, min: 1, max: 5 }
);`);
rep(rules, "slots group title", `{ kind: "group", title: "Spell slots (max / used / left)", items: statrows(`,
  `{ kind: "group", title: "Spell slots", items: statrows(`);

for (const f of [index, rules]) {
  fs.copyFileSync(f.p, f.p + ".bak");
  fs.writeFileSync(f.p, f.s);
  console.log("updated", f.p);
}
