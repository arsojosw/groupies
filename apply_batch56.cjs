// Batch 56: group initiative. Gives the group roll (groupRoll.ts) the initiative list of the open map.
//   node apply_batch56.cjs server\index.ts
// Checks first; if the spot is missing NOTHING is written. Keeps line endings; writes a .bak copy.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const p = process.argv[2];
if (!p || !fs.existsSync(p)) fail("usage: node apply_batch56.cjs <server/index.ts>.");
let s = fs.readFileSync(p, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
if (!s.includes("registerGroupRollHandlers(socket")) fail(`${p}: install batch 54 first (apply_batch54.cjs).`);
if (s.includes("initiative: { // group initiative")) fail(`${p}: batch 56 is already in.`);
const A = [
  `    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),`,
  `  });`,
  `  registerCastHandlers(socket, {`,
].join(nl);
if (s.split(A).length !== 2) fail(`${p}: could not find the end of registerGroupRollHandlers(...) exactly once.`);
s = s.replace(A, [
  `    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),`,
  `    initiative: { // group initiative: the list of the open map (started like the Start initiative button)`,
  `      die: () => initDie(baseOf(camp)),`,
  `      ensure: () => {`,
  `        const b = baseOf(camp);`,
  `        const init = initOf(b);`,
  `        if (init.active) return false;`,
  `        init.active = true;`,
  `        init.startedAt = Date.now();`,
  `        init.round = 1;`,
  `        init.currentId = null;`,
  `        init.entries = Object.values(b.tokens).map((t) => ({ tokenId: t.id, value: null }));`,
  `        save();`,
  `        sendInitiative(b);`,
  `        return true;`,
  `      },`,
  `      set: (tokenId, value) => {`,
  `        const b = baseOf(camp);`,
  `        const init = initOf(b);`,
  `        if (!init.active || !b.tokens[tokenId]) return;`,
  `        let e = init.entries.find((x) => x.tokenId === tokenId);`,
  `        if (!e) init.entries.push((e = { tokenId, value: null }));`,
  `        e.value = clamp(Math.round(value), -99, 999);`,
  `        save();`,
  `        sendInitiative(b);`,
  `      },`,
  `    },`,
  `  });`,
  `  registerCastHandlers(socket, {`,
].join(nl));
fs.copyFileSync(p, p + ".bak");
fs.writeFileSync(p, s);
console.log("updated", p);
