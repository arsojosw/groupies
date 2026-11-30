import { useCallback, useEffect, useState } from "react";
import { socket } from "./socket";

type Info = { scales: Record<string, number>; def: number };

const clean = (r: unknown): Info => {
  const o = (r && typeof r === "object" ? r : {}) as { scales?: unknown; def?: unknown };
  const scales: Record<string, number> = {};
  if (o.scales && typeof o.scales === "object") {
    for (const [k, v] of Object.entries(o.scales as Record<string, unknown>)) if (typeof v === "number") scales[k] = v;
  }
  return { scales, def: typeof o.def === "number" ? o.def : 5 };
};

// Feet per square of every map (each map has its own, the GM sets it in the map's Settings)
export function useMapScales() {
  const [info, setInfo] = useState<Info>({ scales: {}, def: 5 });
  useEffect(() => {
    const hello = () => socket.emit("scaleHello", (r: unknown) => r && setInfo(clean(r)));
    const on = (r: unknown) => setInfo(clean(r));
    socket.on("scales", on);
    socket.on("connect", hello);
    hello();
    return () => {
      socket.off("scales", on);
      socket.off("connect", hello);
    };
  }, []);
  // ft: a number from 1 to 100, or null for the table's default
  const set = useCallback(
    (mapId: string, ft: number | null): Promise<{ error?: string }> =>
      new Promise((resolve) => {
        const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
        socket.emit("setScale", { mapId, ft }, (r: { error?: string }) => {
          window.clearTimeout(t);
          resolve(r ?? {});
        });
      }),
    []
  );
  return { ...info, set };
}
export type MapScalesApi = ReturnType<typeof useMapScales>;
