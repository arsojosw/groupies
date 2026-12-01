import { emoteColor, emoteIcon, emoteImg, emoteList, hasEmote, isSafety } from "./emotes";

// The emoticon of each token (fx.emotes, from the server): it stays until it is turned off.
// It sits in the top right quarter of the token (half its width = a quarter of its area) and lives inside the map
// layer, so it moves and zooms with the token. It pops in when it changes; safety ones (‼️ ⚠️ ⛔️) keep pulsing.
const CELL = 40;
type T = { id: string; x: number; y: number; size: number };

// Up to 3 per token: one fills the top right quarter; two or three are smaller, stacked down the right edge.
export function EmoteLayer({ tokens, emotes }: { tokens: T[]; emotes: Record<string, string[] | string> }) {
  const list = tokens.filter((t) => emoteList(emotes[t.id]).some(hasEmote));
  if (!list.length) return null;
  return (
    <>
      <style>{`
        @keyframes vttEmoteIn {
          0% { transform: scale(0.2); opacity: 0; }
          60% { transform: scale(1.15); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes vttEmotePulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.18); }
        }
      `}</style>
      {list.map((t) => {
        const all = emoteList(emotes[t.id]).filter(hasEmote);
        const side = t.size * CELL;
        const box = all.length === 1 ? side / 2 : side * 0.36; // one: the top right quarter; more: smaller
        return all.map((e, i) => (
          <div
            key={`${t.id}-${e}`} aria-label={`Emoticon ${emoteIcon(e) || "colour circle"}`}
            style={{
              position: "absolute", left: t.x + side - box * (all.length === 1 ? 1 : 0.55), top: t.y + i * box * 0.98, width: box, height: box,
              zIndex: 99999 - i, pointerEvents: "none", display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: box * 0.9, lineHeight: 1, filter: "drop-shadow(0 1px 2px #0008)", transformOrigin: "30% 70%",
              animation: isSafety(e) ? "vttEmoteIn .35s ease-out, vttEmotePulse 1.2s ease-in-out .35s infinite" : "vttEmoteIn .35s ease-out",
            }}
          >
            {emoteColor(e) ? (
              <span style={{ width: "78%", height: "78%", borderRadius: "50%", background: emoteColor(e) as string, border: `${Math.max(1, box / 14)}px solid #fff` }} />
            ) : emoteImg(e) ? (
              <img src={emoteImg(e)} alt="" draggable={false} style={{ width: "92%", height: "92%" }} />
            ) : emoteIcon(e)}
          </div>
        ));
      })}
    </>
  );
}
