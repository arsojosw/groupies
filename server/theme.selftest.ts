// npx tsx theme.selftest.ts
import { registerThemeHandlers, DEFAULT_THEME } from "./themeHandlers";
let pass = 0;
const ok = (c: unknown, m: string) => { if (!c) { console.error("FAIL", m); process.exit(1); } pass++; console.log("  ok  ", m); };
const camp: any = {};
const sent: [string, any][] = [];
const mk = (isGm: boolean) => {
  const h: Record<string, (...a: any[]) => void> = {};
  registerThemeHandlers({ on: (e, cb) => { h[e] = cb; } }, { camp, isGm, save: () => {}, broadcast: (e, p) => sent.push([e, p]) });
  return (e: string, p?: unknown) => { let r: any; h[e](p, (x: unknown) => (r = x)); return r; };
};
const gm = mk(true), pl = mk(false);
ok(JSON.stringify(pl("themeHello")) === JSON.stringify(DEFAULT_THEME), "default theme at first");
ok(gm("setTheme", { bg: "#1E1E1E", border: "#444444", text: "#EEEEEE" }).ok, "GM sets the colours");
ok(pl("themeHello").bg === "#1e1e1e" && sent[0][0] === "theme", "everybody gets them");
ok(pl("setTheme", { bg: "#000000" }).error, "a player cannot change them");
gm("setTheme", { bg: "red", border: "#123456" });
ok(pl("themeHello").bg === "#ffffff" && pl("themeHello").border === "#123456", "bad colours fall back to the default");
gm("setTheme", null);
ok(camp.theme === undefined, "null = back to the default");
console.log(`\n${pass} checks passed`);
