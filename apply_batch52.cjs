// Batch 52: features can have uses that come back on a short or long rest (for the Short rest / Long rest buttons).
//   node apply_batch52.cjs <server rulesets/dnd5e.ts>
// Checks first; if the spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch52.cjs <rulesets/dnd5e.ts>.");
let s = fs.readFileSync(p, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
if (s.includes('id: "recharge"')) fail(`${p}: batch 52 is already in.`);
const A = `      { id: "lvl", type: "number", label: "Level", default: 1, min: 0, max: 20 },`;
if (s.split(A).length !== 2) fail(`${p}: could not find the features list's Level column exactly once.`);
s = s.replace(A, [
  A,
  `      { id: "uses", type: "number", label: "Uses", default: 0, min: 0, max: 99, hint: "How many times it can be used (0 = no limit)" },`,
  `      { id: "used", type: "number", label: "Used", default: 0, min: 0, max: 99 },`,
  `      { id: "recharge", type: "select", label: "Comes back on", default: "", options: [`,
  `        { value: "", label: "-" }, { value: "short", label: "Short or long rest" }, { value: "long", label: "Long rest" },`,
  `      ] },`,
].join(nl));
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
