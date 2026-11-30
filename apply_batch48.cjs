// Batch 48: "Select class" / "Level up" on a character sheet open the Library tab at Classes.
//   node apply_batch48.cjs <client Game.tsx>
// Checks first; if a spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch48.cjs <Game.tsx>.");
let s = fs.readFileSync(p, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
const n = (sub) => s.split(sub).length - 1;
if (n("onClassRequest") > 0) fail(`${p}: batch 48 is already in.`);
const A = ["  // ---------- panel ----------", "  const openTab = (t: Tab) => {"].join(nl);
if (n(A) !== 1) fail(`${p}: could not find the panel's openTab exactly once.`);
const i = s.indexOf("import ");
if (i < 0) fail(`${p}: no import line.`);
s = s.slice(0, i) + `import { onClassRequest } from "./classRequest";` + nl + s.slice(i);
s = s.replace(A, [
  "  // a sheet's \"Select class\" / \"Level up\": show the Library tab (its class browser takes the request)",
  "  useEffect(() => onClassRequest(() => { setTab(\"library\"); setOpen(true); }), []);",
  "",
  A,
].join(nl));
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
