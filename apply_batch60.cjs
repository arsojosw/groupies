// Batch 60: D&D 5e Character tab - Name, Ancestry / Race and Background on one row (3 columns).
//   node apply_batch60.cjs server\rulesets\dnd5e.ts
// Checks first; if a spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch60.cjs <rulesets/dnd5e.ts>.");
let s = fs.readFileSync(p, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
if (s.includes(`fields: ["name", "ancestry", "background"]`)) fail(`${p}: batch 60 is already in.`);
const once = (a, b) => {
  if (s.split(a).length !== 2) fail(`${p}: could not find exactly once:\n  ${a.trim()}`);
  s = s.replace(a, b);
};
once(`        { kind: "grid", columns: 1, fields: ["name"] },`, `        { kind: "grid", columns: 3, fields: ["name", "ancestry", "background"] },`);
once(`        { kind: "grid", columns: 2, fields: ["ancestry", "background"] },${nl}`, "");
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
