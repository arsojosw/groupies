// Batch 65: one Ruler button instead of three. It turns the last used ruler on (or off); the bar it opens has the
// three rulers to switch between: Line, Circle, Ranges.
//   node apply_batch65.cjs client\src\Game.tsx
// Checks first; if a spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch65.cjs <client/src/Game.tsx>.");
let s = fs.readFileSync(p, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
if (s.includes("lastRuler")) fail(`${p}: batch 65 is already in.`);
const L = (...lines) => lines.join(nl);
const once = (a, b) => {
  if (s.split(a).length !== 2) fail(`${p}: could not find exactly once:\n  ${a.trim()}`);
  s = s.replace(a, b);
};
// 1. remember the last ruler
const T = `  const [tool, setTool] = useState<Tool>("none");`;
once(T, L(T, `  const [lastRuler, setLastRuler] = useState<"line" | "circle" | "range">("line"); // the Ruler button turns this one on`));
// 2. the three buttons -> one
const START = `        {RULER_BUTTONS.map((b) => {`;
const i = s.indexOf(START);
if (i < 0 || s.indexOf(START, i + 1) >= 0) fail(`${p}: could not find the ruler buttons exactly once.`);
const END = `${nl}        })}`;
const j = s.indexOf(END, i);
if (j < 0 || !s.slice(i, j).includes(`setTool((cur) => (cur === b.id ? "none" : b.id));`)) fail(`${p}: the ruler buttons are not as expected.`);
s = s.slice(0, i) + L(
  `        {(() => {`,
  `          // One Ruler button: it turns the last used ruler on or off; the bar it opens switches between the three`,
  `          const on = tool !== "none";`,
  `          const cur = RULER_BUTTONS.find((b) => b.id === (on ? tool : lastRuler)) ?? RULER_BUTTONS[0];`,
  `          return (`,
  `            <button`,
  `              title="Ruler (line, circle, ranges)"`,
  `              aria-label="Ruler" aria-pressed={on}`,
  `              onClick={() => {`,
  `                setMenuOpen(false);`,
  `                setPolyMode(false);`,
  `                setPolyPoints([]);`,
  `                setTool((t) => (t === "none" ? lastRuler : "none"));`,
  `              }}`,
  `              style={{`,
  `                ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",`,
  `                display: "flex", alignItems: "center", justifyContent: "center",`,
  `                border: on ? "3px solid #f1c40f" : "1px solid #bbb", background: on ? "#fff6cc" : "#fff",`,
  `              }}`,
  `            >`,
  `              <img`,
  `                src={cur.src} alt="" width={22} height={22} draggable={false}`,
  `                style={{ mixBlendMode: "multiply", pointerEvents: "none" }}`,
  `              />`,
  `            </button>`,
  `          );`,
  `        })()}`,
) + s.slice(j + END.length);
// 3. the bar: pick one of the three
const H = `          <span>{tool !== "none" ? TOOL_HELP[tool] : "A measurement is on the map."}</span>`;
once(H, L(
  `          <span style={{ display: "inline-flex", gap: 4 }}>`,
  `            {RULER_BUTTONS.map((b) => (`,
  `              <button`,
  `                key={b.id} title={b.label} aria-label={b.label} aria-pressed={tool === b.id}`,
  `                onClick={() => {`,
  `                  setLastRuler(b.id);`,
  `                  setPolyMode(false);`,
  `                  setPolyPoints([]);`,
  `                  setTool(b.id);`,
  `                }}`,
  `                style={{`,
  `                  width: 32, height: 32, padding: 0, borderRadius: 8, cursor: "pointer",`,
  `                  display: "inline-flex", alignItems: "center", justifyContent: "center",`,
  `                  border: tool === b.id ? "2px solid #f1c40f" : "1px solid #bbb", background: tool === b.id ? "#fff6cc" : "#fff",`,
  `                }}`,
  `              >`,
  `                <img src={b.src} alt="" width={20} height={20} draggable={false} style={{ mixBlendMode: "multiply", pointerEvents: "none" }} />`,
  `              </button>`,
  `            ))}`,
  `          </span>`,
  H,
));
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
