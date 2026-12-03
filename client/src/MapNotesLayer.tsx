import type { MapNotesApi } from "./useMapNotes";
import { NoteGlyph } from "./NoteIcons";

// The notes of the open map, drawn in map coordinates. A tap on one is handled by Game.tsx (data-note-id).
// "sc" keeps their size on screen the same when the map is zoomed.
// Batch 88: the note symbols are under the tokens (a token on a note can still be picked); an open note's text
// stays above the tokens so it can be read. No z-index on the wrappers, so the symbols and texts sit in the
// same stack as the tokens.
export function MapNotesLayer({ api, sc }: { api: MapNotesApi; sc: (n: number) => string }) {
  if (api.notes.length === 0) return null;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0 }}>
      {api.notes.map((n) => {
        const shown = api.open.includes(n.id);
        const below = n.y < 140; // near the top edge the text goes under the symbol
        return (
          <div
            key={n.id}
            style={{ position: "absolute", left: n.x, top: n.y, width: 0, height: 0 }}
          >
            <div
              data-note-id={n.id}
              title={shown ? "Hide the note" : "Show the note"}
              style={{
                position: "absolute", left: 0, top: 0, width: sc(30), height: sc(30), transform: "translate(-50%, -50%)", zIndex: 0,
                cursor: "pointer", pointerEvents: "auto", filter: shown ? "drop-shadow(0 0 4px #f1c40f)" : "drop-shadow(0 1px 2px #0008)",
              }}
            >
              <NoteGlyph icon={n.icon} color={n.color} size="100%" />
            </div>
            {shown && (
              <div
                style={{
                  position: "absolute", left: 0, [below ? "top" : "bottom"]: sc(22), transform: "translateX(-50%)", zIndex: 99990,
                  width: sc(210), padding: sc(8), borderRadius: sc(8), boxSizing: "border-box",
                  background: "#fffbe8", color: "#222", border: "1px solid #b9a84a", boxShadow: "0 2px 8px #0005",
                  fontSize: sc(13), lineHeight: 1.35, whiteSpace: "pre-wrap", overflowWrap: "anywhere", pointerEvents: "none",
                }}
              >
                {n.text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
