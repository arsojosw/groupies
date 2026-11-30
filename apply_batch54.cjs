// Batch 54: group rolls. Wires server/groupRoll.ts into index.ts and the button + pop-up into Game.tsx.
//   node apply_batch54.cjs server\index.ts client\src\Game.tsx
// Checks both files first; if a spot is missing NOTHING is written. Keeps line endings; writes .bak copies.
const fs = require("fs");
const fail = (m) => { console.error(m + " Nothing was changed."); process.exit(1); };
const files = process.argv.slice(2);
if (files.length !== 2 || !files.every((f) => fs.existsSync(f))) fail("usage: node apply_batch54.cjs <server/index.ts> <client/src/Game.tsx>.");
const out = [];
for (const p of files) {
  let s = fs.readFileSync(p, "utf8");
  const nl = s.includes("\r\n") ? "\r\n" : "\n";
  const once = (a, b) => {
    if (s.split(a).length !== 2) fail(`${p}: could not find exactly once:\n  ${a.split("\n")[0]}`);
    s = s.replace(a, b);
  };
  if (s.includes("registerCastHandlers(socket")) {
    if (s.includes("registerGroupRollHandlers")) fail(`${p}: batch 54 is already in.`);
    once(`import { registerCastHandlers } from "./castSpell";`, `import { registerCastHandlers } from "./castSpell";${nl}import { registerGroupRollHandlers } from "./groupRoll";`);
    once(`  registerCastHandlers(socket, {`, [
      `  registerGroupRollHandlers(socket, {`,
      `    camp: baseOf(camp), acc, isGm,`,
      `    toAll: (ev, payload) => io.to(everyone(baseOf(camp))).emit(ev, payload),`,
      `    postRoll: (roll) => postMsg(camp, acc, { to: null, kind: "roll", roll }),`,
      `    postAction: (text) => postMsg(camp, acc, { to: null, kind: "action", text }),`,
      `  });`,
      `  registerCastHandlers(socket, {`,
    ].join(nl));
  } else if (s.includes("<SafetyAlerts isGm={isGm} />")) {
    if (s.includes("GroupRollLayer")) fail(`${p}: batch 54 is already in.`);
    once(`import { SafetyAlerts } from "./SafetyAlerts";`, `import { SafetyAlerts } from "./SafetyAlerts";${nl}import { GroupRollButton, GroupRollLayer } from "./GroupRoll";`);
    once(`{isGm && <FxButton api={fx} floating={floating} />}`, `{isGm && <FxButton api={fx} floating={floating} />}${nl}      {isGm && <GroupRollButton floating={floating} />}`);
    once(`<SafetyAlerts isGm={isGm} />`, `<SafetyAlerts isGm={isGm} />${nl}      <GroupRollLayer isGm={isGm} meId={me.id} />`);
  } else fail(`${p}: this is neither server index.ts nor client Game.tsx.`);
  out.push([p, s]);
}
for (const [p, s] of out) {
  fs.copyFileSync(p, p + ".bak");
  fs.writeFileSync(p, s);
  console.log("updated", p);
}
