import { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "./socket";

export type WeatherKind = "none" | "rain" | "snow" | "embers" | "storm" | "fog" | "mist"
  | "autumn" | "sakura" | "sunlight_tl" | "sunlight_tc" | "sunlight_tr"; // sunlight: rays from the top left / top / top right
export type Weather = { kind: WeatherKind; level: 1 | 2 | 3; tint?: string }; // tint "#rrggbb": paid tiers

const KINDS: WeatherKind[] = ["none", "rain", "snow", "embers", "storm", "fog", "mist", "autumn", "sakura", "sunlight_tl", "sunlight_tc", "sunlight_tr"];
const REDUCE_KEY = "vtt:reduceFx";

const clean = (w: unknown): Weather => {
  const o = (w && typeof w === "object" ? w : {}) as { kind?: unknown; level?: unknown; tint?: unknown };
  const kind = KINDS.find((k) => k === o.kind) ?? "none";
  const n = Math.round(Number(o.level));
  const tint = typeof o.tint === "string" && /^#[0-9a-f]{6}$/i.test(o.tint) ? o.tint.toLowerCase() : undefined;
  return { kind, level: (n === 1 || n === 3 ? n : 2) as 1 | 2 | 3, ...(tint ? { tint } : {}) };
};

// "Reduce effects" is per device: fewer particles and no lightning flashes. Starts on when the system asks for less motion.
const loadReduce = (): boolean => {
  try {
    const v = localStorage.getItem(REDUCE_KEY);
    if (v !== null) return v === "1";
  } catch { /* ignore */ }
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};

// The weather of the open map. The GM sets it (setWeather); everybody receives it.
export function useWeather() {
  const [state, setState] = useState<Weather>({ kind: "none", level: 2 });
  const [reduce, setReduceState] = useState(loadReduce);
  const [canTint, setCanTint] = useState(false); // GM on a paid tier
  const tintRef = useRef<string | undefined>(undefined);
  tintRef.current = state.tint;

  useEffect(() => {
    const hello = () =>
      socket.emit("weatherHello", (w: unknown) => {
        if (!w) return;
        setState(clean(w));
        setCanTint((w as { canTint?: unknown }).canTint === true);
      });
    const onWeather = (w: unknown) => setState(clean(w));
    socket.on("weather", onWeather);
    socket.on("connect", hello); // again after a lost connection
    socket.on("scene", hello); // the GM opened another map: it has its own weather
    hello();
    return () => {
      socket.off("weather", onWeather);
      socket.off("connect", hello);
      socket.off("scene", hello);
    };
  }, []);

  const set = useCallback(
    // tint: left out = keep the current one, null = the normal colours
    (kind: WeatherKind, level: 1 | 2 | 3, tint?: string | null): Promise<{ error?: string }> =>
      new Promise((resolve) => {
        const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
        const keep = tint === undefined ? tintRef.current : tint ?? undefined;
        socket.emit("setWeather", { kind, level, ...(keep ? { tint: keep } : {}) }, (r: { error?: string }) => {
          window.clearTimeout(t);
          resolve(r ?? {});
        });
      }),
    []
  );

  const setReduce = useCallback((v: boolean) => {
    setReduceState(v);
    try { localStorage.setItem(REDUCE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
  }, []);

  return { state, reduce, set, setReduce, canTint };
}
export type WeatherApi = ReturnType<typeof useWeather>;
