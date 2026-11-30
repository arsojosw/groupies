// Batch 59: D&D 5e Character tab - the Vitals (HP, Temp HP, Max HP, AC, Speed, Exhaustion) move up, into the top box
// under Ancestry / Background, as one compact row.
//   node apply_batch59.cjs server\rulesets\dnd5e.ts
// Checks first; if a spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch59.cjs <rulesets/dnd5e.ts>.");
let s = fs.readFileSync(p, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
if (!s.includes(`title: "Vitals"`)) fail(`${p}: batch 59 is already in (no Vitals box).`);
const once = (a, b) => {
  if (s.split(a).length !== 2) fail(`${p}: could not find exactly once:\n  ${a.split(nl)[0]}`);
  s = s.replace(a, b);
};
const vit = `{ kind: "grid", columns: 6, compact: true, fields: ["hp", "hp_temp", "hpMax", "ac", "speed", "exhaustion"] },`;
once([`  { kind: "group", title: "Vitals", items: [`, `    ${vit}`, `  ] },`, ``].join(nl), "");
const A = `        { kind: "grid", columns: 2, fields: ["ancestry", "background"] },`;
once(A, A + nl + `        ${vit}`);
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
