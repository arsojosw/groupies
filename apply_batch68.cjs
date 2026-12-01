// Batch 68: a player dragging a token - the GM sees the same distance line ("30 ft · 6 sq") live on their screen.
//   node apply_batch68.cjs server\index.ts client\src\Game.tsx
// Needs batch 61 (the distance line) in Game.tsx. Checks both files first; if a spot is missing NOTHING is written.
// Keeps line endings; writes .bak copies.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const files = process.argv.slice(2);
if (files.length !== 2 || !files.every((f) => fs.existsSync(f))) fail("usage: node apply_batch68.cjs <server/index.ts> <client/src/Game.tsx>.");
const out = [];
for (const p of files) {
  let s = fs.readFileSync(p, "utf8");
  const nl = s.includes("\r\n") ? "\r\n" : "\n";
  const L = (...lines) => lines.join(nl);
  const once = (a, b) => {
    if (s.split(a).length !== 2) fail(`${p}: could not find exactly once:\n  ${a.split(nl)[0].trim()}`);
    s = s.replace(a, b);
  };
  if (s.includes(`socket.on("ping", (p: { x?: number; y?: number }) => {`)) {
    // ---------------- server: pass a player's drag start / end on to the GM ----------------
    if (s.includes(`"moveRuler"`)) fail(`${p}: batch 68 is already in.`);
    const A = `  socket.on("ping", (p: { x?: number; y?: number }) => {`;
    once(A, L(
      `  // A player drags their token: the GM sees its distance line too (start point, then "done" on the drop)`,
      `  socket.on("moveRuler", (p: { tokenId?: string; ax?: number; ay?: number; done?: boolean }) => {`,
      `    if (isGm || !allow(socket, "moveRuler", 30, 10_000)) return;`,
      `    const t = typeof p?.tokenId === "string" ? camp.tokens[p.tokenId] : undefined;`,
      `    if (!t || t.ownerId !== acc.id) return;`,
      `    if (p.done === true) {`,
      `      io.to(mapRooms(camp, "gm")).emit("moveRuler", { tokenId: t.id, done: true });`,
      `      return;`,
      `    }`,
      `    const ax = Number(p.ax);`,
      `    const ay = Number(p.ay);`,
      `    if (!Number.isFinite(ax) || !Number.isFinite(ay)) return;`,
      `    io.to(mapRooms(camp, "gm")).emit("moveRuler", { tokenId: t.id, ax: clamp(ax, 0, camp.map.w), ay: clamp(ay, 0, camp.map.h) });`,
      `  });`,
      A,
    ));
  } else if (s.includes("const moveSvg = (() => {")) {
    // ---------------- client ----------------
    if (s.includes("remoteRulers")) fail(`${p}: batch 68 is already in.`);
    // state
    const S = `  const moveRulerTimer = useRef<number | undefined>(undefined);`;
    once(S, L(S,
      `  // GM: players' tokens being dragged right now (from the server): where each drag started`,
      `  const [remoteRulers, setRemoteRulers] = useState<Record<string, { ax: number; ay: number; done?: boolean }>>({});`,
      `  const remoteRulerTimers = useRef<Record<string, number>>({});`,
      `  const moveRulerSent = useRef<string | null>(null); // player: the drag the GM was told about`,
    ));
    // listen (GM)
    const P = `    socket.on("pinged", (p: PingEvent) => {`;
    once(P, L(
      `    // GM: a player drags a token - draw its distance line until 1.5 s after the drop`,
      `    socket.on("moveRuler", (p: { tokenId?: string; ax?: number; ay?: number; done?: boolean }) => {`,
      `      if (!p || typeof p.tokenId !== "string") return;`,
      `      const id = p.tokenId;`,
      `      const drop = () => setRemoteRulers((all) => { const n = { ...all }; delete n[id]; return n; });`,
      `      window.clearTimeout(remoteRulerTimers.current[id]);`,
      `      if (p.done) {`,
      `        setRemoteRulers((all) => (all[id] ? { ...all, [id]: { ...all[id], done: true } } : all));`,
      `        remoteRulerTimers.current[id] = window.setTimeout(drop, 1500);`,
      `      } else if (typeof p.ax === "number" && typeof p.ay === "number") {`,
      `        const { ax, ay } = p;`,
      `        setRemoteRulers((all) => ({ ...all, [id]: { ax, ay } }));`,
      `        remoteRulerTimers.current[id] = window.setTimeout(drop, 30000); // a drag that never ended (lost connection)`,
      `      }`,
      `    });`,
      P,
    ));
    once(`            socket.off("pinged");`, L(`            socket.off("pinged");`, `      socket.off("moveRuler");`));
    // player: tell the server when a drag starts and ends
    const D = `      setMoveRuler((r) => (r && r.id === g.id && !r.done ? r : { id: g.id, ax: t.x + (t.size * CELL) / 2, ay: t.y + (t.size * CELL) / 2 }));`;
    once(D, L(D,
      `      if (!isGm && moveRulerSent.current !== g.id) {`,
      `        moveRulerSent.current = g.id;`,
      `        socket.emit("moveRuler", { tokenId: g.id, ax: t.x + (t.size * CELL) / 2, ay: t.y + (t.size * CELL) / 2 });`,
      `      }`,
    ));
    const F = `    setMoveRuler((r) => (r && r.id === g.id ? { ...r, done: true } : r));`;
    once(F, L(F,
      `    if (moveRulerSent.current === g.id) {`,
      `      socket.emit("moveRuler", { tokenId: g.id, done: true });`,
      `      moveRulerSent.current = null;`,
      `    }`,
    ));
    // draw mine and the players' ones
    const OLD = L(
      `  const moveSvg = (() => {`,
      `    const t = moveRuler ? tokens[moveRuler.id] : undefined;`,
      `    if (!moveRuler || !t) return null;`,
      `    const b = tokenCenter(t);`,
      `    const dx = Math.abs(b.x - moveRuler.ax);`,
      `    const dy = Math.abs(b.y - moveRuler.ay);`,
      `    if (Math.hypot(dx, dy) < CELL / 3) return null;`,
      `    const sq = Math.round(Math.max(dx, dy) / CELL);`,
      `    const ft = Math.round(sq * measure.ftPerSquare * 10) / 10;`,
      `    return (`,
      `      <>`,
      `        <line`,
      `          x1={moveRuler.ax} y1={moveRuler.ay} x2={b.x} y2={b.y}`,
      `          stroke="#e74c3c" strokeLinecap="round" opacity={0.9} style={{ strokeWidth: sc(3) }}`,
      `        />`,
      `        {dot(moveRuler.ax, moveRuler.ay, "#e74c3c")}`,
      `        <text x={(moveRuler.ax + b.x) / 2} y={(moveRuler.ay + b.y) / 2} dy="-0.7em" textAnchor="middle" style={{ ...labelStyle, fill: "#c0392b" }}>`,
      `          {ft} ft · {sq} sq`,
      `        </text>`,
      `      </>`,
      `    );`,
      `  })();`,
    );
    once(OLD, L(
      `  const moveSvg = (() => {`,
      `    // mine, and (GM) the players' drags`,
      `    const all: { key: string; id: string; ax: number; ay: number }[] = [];`,
      `    if (moveRuler) all.push({ key: "me", id: moveRuler.id, ax: moveRuler.ax, ay: moveRuler.ay });`,
      `    if (isGm) for (const [id, r] of Object.entries(remoteRulers)) if (!moveRuler || moveRuler.id !== id) all.push({ key: id, id, ax: r.ax, ay: r.ay });`,
      `    const lines = all.map(({ key, id, ax, ay }) => {`,
      `      const t = tokens[id];`,
      `      if (!t) return null;`,
      `      const b = tokenCenter(t);`,
      `      const dx = Math.abs(b.x - ax);`,
      `      const dy = Math.abs(b.y - ay);`,
      `      if (Math.hypot(dx, dy) < CELL / 3) return null;`,
      `      const sq = Math.round(Math.max(dx, dy) / CELL);`,
      `      const ft = Math.round(sq * measure.ftPerSquare * 10) / 10;`,
      `      return (`,
      `        <g key={key}>`,
      `          <line`,
      `            x1={ax} y1={ay} x2={b.x} y2={b.y}`,
      `            stroke="#e74c3c" strokeLinecap="round" opacity={0.9} style={{ strokeWidth: sc(3) }}`,
      `          />`,
      `          {dot(ax, ay, "#e74c3c")}`,
      `          <text x={(ax + b.x) / 2} y={(ay + b.y) / 2} dy="-0.7em" textAnchor="middle" style={{ ...labelStyle, fill: "#c0392b" }}>`,
      `            {key === "me" ? "" : \`\${t.label}: \`}{ft} ft · {sq} sq`,
      `          </text>`,
      `        </g>`,
      `      );`,
      `    }).filter(Boolean);`,
      `    return lines.length ? <>{lines}</> : null;`,
      `  })();`,
    ));
  } else fail(`${p}: this is neither server index.ts nor client Game.tsx with batch 61.`);
  out.push([p, s]);
}
for (const [p, s] of out) {
  fs.copyFileSync(p, p + ".bak");
  fs.writeFileSync(p, s);
  console.log("updated", p);
}
