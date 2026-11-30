import { useState } from "react";
import type { MapScalesApi } from "./useMapScales";

// One line in a map's Settings: "Feet per square [ 5 ] Apply". It sits inside the same wrapping row as "Squares across".
export function MapScaleRow({ mapId, api }: { mapId: string; api: MapScalesApi }) {
  const own = api.scales[mapId];
  const shown = own ?? api.def;
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const apply = async () => {
    const v = (draft ?? String(shown)).trim();
    const r = await api.set(mapId, v === "" ? null : Number(v));
    if (r.error) setNote(r.error);
    else {
      setNote("");
      setDraft(null);
    }
  };
  return (
    <>
      <span style={{ flexBasis: "100%", height: 0 }} />
      <label style={{ fontSize: 13 }} title="How many feet one square of this map is. The rulers and distances use it.">
        Feet per square{" "}
        <input
          type="number" min={1} max={100} step="any" style={{ width: 60 }}
          value={draft ?? String(shown)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") apply(); }}
        />
      </label>
      <button onClick={apply}>Apply</button>
      {own === undefined && draft === null && <span style={{ fontSize: 12, color: "#777" }}>default</span>}
      {note && <span style={{ fontSize: 12, color: "#c0392b" }}>{note}</span>}
    </>
  );
}
