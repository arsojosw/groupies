import { useOnlyOnePopup } from "./onePopup";
import { TintPicker } from "./TintPicker";
import { useState } from "react";
import type { CSSProperties } from "react";
import type { WeatherApi, WeatherKind } from "./useWeather";

const KIND_LABEL: Record<WeatherKind, string> = {
  none: "None", rain: "Rain", snow: "Snow", embers: "Embers", storm: "Storm", fog: "Fog", mist: "Mist",
  autumn: "Autumn leaves", sakura: "Sakura", sunlight_tr: "Harsh sunlight", sunlight_tc: "Harsh sunlight", sunlight_tl: "Harsh sunlight",
};
// one "Harsh sunlight" button (top right); once it is on, three small buttons choose where the light comes from
const KINDS = (Object.keys(KIND_LABEL) as WeatherKind[]).filter((k) => k !== "sunlight_tc" && k !== "sunlight_tl");
const SUN_FROM: [WeatherKind, string, string][] = [["sunlight_tl", "↖", "From the top left corner"], ["sunlight_tc", "↑", "From the top centre"], ["sunlight_tr", "↗", "From the top right corner"]];
const LEVELS: [1 | 2 | 3, string][] = [[1, "Light"], [2, "Medium"], [3, "Heavy"]];

// The round button in the tool column. The GM chooses the weather of the open map; everybody can reduce the effects.
export function WeatherButton({ api, isGm, floating }: { api: WeatherApi; isGm: boolean; floating: CSSProperties }) {
  const [open, setOpen] = useState(false);
  useOnlyOnePopup("weather", open, () => setOpen(false)); // only one tool pop-up open at a time
  const [err, setErr] = useState("");
  const { state } = api;
  const on = state.kind !== "none";
  void on; // batch 45: a running weather no longer keeps the button highlighted
  const choose = async (kind: WeatherKind, level: 1 | 2 | 3) => setErr((await api.set(kind, level)).error ?? "");
  const pill = (active: boolean): CSSProperties => ({
    padding: "3px 9px", fontSize: 13, cursor: "pointer", borderRadius: 14,
    border: active ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)", background: active ? "#f1c40f33" : "transparent", color: "inherit",
  });
  return (
    <div style={{ position: "relative" }}>
      <button
        title="Weather" aria-label="Weather" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        style={{
          ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
          border: open ? "3px solid #f1c40f" : "1px solid #bbb", background: open ? "#fff6cc" : "#fff",
        }}
      >
        <img src="/assets/weather.webp" alt="" width={22} height={22} draggable={false} style={{ mixBlendMode: "multiply", pointerEvents: "none" }} />
      </button>
      {open && (
        <div
          style={{
            ...floating, position: "absolute", left: 52, top: 0, padding: "10px 12px", width: 230, fontSize: 13,
            zIndex: 5 /* batch 46: theme colours */,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Weather{isGm ? " of this map" : `: ${KIND_LABEL[state.kind]}`}</div>
          {isGm && (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {KINDS.map((k) => (
                  k === "sunlight_tr" ? (
                  <span key={k} style={{ display: "contents" }}>
                    <button style={pill(state.kind.startsWith("sunlight"))} onClick={() => choose(state.kind.startsWith("sunlight") ? state.kind : "sunlight_tr", state.level)}>{KIND_LABEL[k]}</button>
                    {state.kind.startsWith("sunlight") && SUN_FROM.map(([sk, label, title]) => (
                      <button key={sk} title={title} aria-label={title} style={{ ...pill(state.kind === sk), padding: "3px 8px" }} onClick={() => choose(sk, state.level)}>{label}</button>
                    ))}
                  </span>
                ) : (
                  <button key={k} style={pill(state.kind === k)} onClick={() => choose(k, state.level)}>{KIND_LABEL[k]}</button>
                )
                ))}
              </div>
              {state.kind !== "none" && (
                <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                  {LEVELS.map(([lv, name]) => (
                    <button key={lv} style={pill(state.level === lv)} onClick={() => choose(state.kind, lv)}>{name}</button>
                  ))}
                </div>
              )}
              {err && <div style={{ color: "#c0392b", marginTop: 6 }}>{err}</div>}
            </>
          )}
          {isGm && state.kind !== "none" && (
            <TintPicker
              value={state.tint} allowed={api.canTint} fallback={state.kind === "autumn" ? "#d6621f" : state.kind === "sakura" ? "#ffb7c5" : state.kind.startsWith("sunlight") ? "#ffecaa" : state.kind === "embers" ? "#ff8c28" : state.kind === "rain" || state.kind === "storm" ? "#bed2ff" : "#ffffff"}
              onChange={async (tint) => setErr((await api.set(state.kind, state.level, tint)).error ?? "")}
            />
          )}
          <label style={{ display: "block", marginTop: 10 }} title="Fewer particles and no lightning flashes, on this device only">
            <input type="checkbox" checked={api.reduce} onChange={(e) => api.setReduce(e.target.checked)} /> Reduce effects
          </label>
        </div>
      )}
    </div>
  );
}
