// Batch 75: D&D 5e tables hide the token action buttons (melee, ranged, spell, potion) for everyone.
//   node apply_batch75.cjs client\src\Game.tsx
// Checks first; if the spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch75.cjs <client/src/Game.tsx>.");
let s = fs.readFileSync(p, "utf8");
if (s.includes(`actionToken && isGm && sheets.engine !== "dnd5e"`)) fail(`${p}: batch 75 is already in.`);
const A = `      {actionToken && isGm && (`;
if (s.split(A).length !== 2) fail(`${p}: could not find the token action buttons ("{actionToken && isGm && (") exactly once.`);
s = s.replace(A, `      {actionToken && isGm && sheets.engine !== "dnd5e" && ( /* D&D 5e: no action buttons (sheets do the rolls) */`);
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
