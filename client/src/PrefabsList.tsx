import { useState } from "react";
import type { CSSProperties } from "react";
import type { SavedToken as Saved } from "./types";

type SavedToken = Saved & { sheetId?: string }; // the server adds sheetId (your types.ts may not list it yet)
import { TrashIcon } from "./TrashIcon";

// Library tab, GM: saved tokens ("prefabs"). A prefab is a template you put on any map as often as you like.
// Saved tokens that follow a character sheet are not listed here: the Tokens tab lists those sheets (with the
// saved picture) and puts them on the map.
const rowStyle: CSSProperties = {
  display: "flex", alignItems: "center", gap: 6, padding: "4px 0", borderTop: "1px solid #eee",
};
const iconBtn: CSSProperties = {
  width: 30, height: 28, padding: 0, cursor: "pointer", flex: "none",
  display: "inline-flex", alignItems: "center", justifyContent: "center",
};

export function PrefabsList(props: {
  library: SavedToken[];
  add: (s: SavedToken) => void;
  duplicate: (s: SavedToken) => void;
  remove: (s: SavedToken) => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const plain = props.library.filter((s) => !s.sheetId);

  const row = (s: SavedToken) => (
    <div key={s.id} style={rowStyle}>
      <span
        style={{
          width: 26, height: 26, borderRadius: "50%", flex: "none", border: "1px solid #bbb",
          background: s.image ? `url("${s.image}") center / cover no-repeat` : s.color,
        }}
      />
      <div style={{ flex: 1, minWidth: 0, lineHeight: 1.15 }}>
        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600, fontSize: 14 }}>{s.label}</div>
        <div style={{ fontSize: 11, color: "#777" }}>{s.size}x{s.size} · HP {s.maxHp}{s.sheetId ? " · sheet" : ""}</div>
      </div>
      {confirm === s.id ? (
        <>
          <button style={{ color: "#c0392b", fontSize: 12 }} onClick={() => { setConfirm(null); props.remove(s); }}>Delete</button>
          <button style={{ fontSize: 12 }} onClick={() => setConfirm(null)}>No</button>
        </>
      ) : (
        <>
          <button style={iconBtn} onClick={() => props.add(s)} title="Add to map" aria-label="Add to map">
            <img src="/add-to-map.png" alt="" width={20} height={20} />
          </button>
          <button style={iconBtn} onClick={() => props.duplicate(s)} title={s.sheetId ? "Duplicate (also copies its character sheet)" : "Duplicate"} aria-label="Duplicate">⧉</button>
          <button style={{ ...iconBtn, color: "#c0392b" }} onClick={() => setConfirm(s.id)} aria-label="Delete saved token">
            <TrashIcon title="Delete saved token" />
          </button>
        </>
      )}
    </div>
  );

  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontWeight: 600 }}>Prefabs ({plain.length})</div>
      <div style={{ fontSize: 12, color: "#777", marginBottom: 4 }}>
        Reusable tokens (monsters, NPCs, objects). Save one with the 📚 button on a token's toolbar; "Add to map" puts a
        fresh copy in the middle of your view.
      </div>
      {plain.length === 0 && <div style={{ color: "#777", fontSize: 13 }}>No prefabs yet.</div>}
      {plain.map(row)}
    </div>
  );
}
