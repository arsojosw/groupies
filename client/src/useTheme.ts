import { useCallback, useEffect, useState } from "react";
import { socket } from "./socket";

// The colours of windows, panels and pop-ups at this table (the GM picks them in Settings).
// They are put on the page as CSS variables: --vtt-bg, --vtt-border, --vtt-text, --vtt-subtext (labels, hints).
export type Theme = { bg: string; border: string; text: string; subtext: string };
export const DEFAULT_THEME: Theme = { bg: "#ffffff", border: "#bbbbbb", text: "#222222", subtext: "#777777" };
export const THEME_PRESETS: { name: string; theme: Theme }[] = [
  { name: "Light", theme: DEFAULT_THEME },
  { name: "Parchment", theme: { bg: "#f4ead5", border: "#a0825a", text: "#3b2a17", subtext: "#7a6248" } },
  { name: "Night", theme: { bg: "#23262d", border: "#4b5160", text: "#e8e8e8", subtext: "#a3a9b5" } },
  { name: "Forest", theme: { bg: "#e9f1e4", border: "#6b8f5a", text: "#1f3319", subtext: "#5b7350" } },
];
const ok = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
const clean = (t: unknown): Theme => {
  const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
  return { bg: ok(o.bg) ? o.bg : DEFAULT_THEME.bg, border: ok(o.border) ? o.border : DEFAULT_THEME.border, text: ok(o.text) ? o.text : DEFAULT_THEME.text,
    subtext: ok(o.subtext) ? o.subtext : DEFAULT_THEME.subtext };
};
function apply(t: Theme) {
  const r = document.documentElement.style;
  r.setProperty("--vtt-bg", t.bg);
  r.setProperty("--vtt-border", t.border);
  r.setProperty("--vtt-text", t.text);
  r.setProperty("--vtt-subtext", t.subtext);
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(DEFAULT_THEME);
  useEffect(() => {
    const on = (t: unknown) => { const c = clean(t); setThemeState(c); apply(c); };
    const hello = () => socket.emit("themeHello", on);
    socket.on("theme", on);
    socket.on("connect", hello);
    hello();
    return () => { socket.off("theme", on); socket.off("connect", hello); };
  }, []);
  // preview: show the colours on this screen only (while a colour picker is dragged)
  const preview = useCallback((t: Theme) => apply(t), []);
  const save = useCallback(
    (t: Theme | null): Promise<{ error?: string }> =>
      new Promise((resolve) => {
        const timer = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
        socket.emit("setTheme", t, (r: { error?: string }) => { window.clearTimeout(timer); resolve(r ?? {}); });
      }),
    []
  );
  return { theme, preview, save };
}
export type ThemeApi = ReturnType<typeof useTheme>;
