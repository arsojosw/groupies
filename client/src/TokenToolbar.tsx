import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as RPointerEvent, ReactNode } from "react";
import type { Token } from "./types";
import type { TokenFx } from "./useFx";
import { TOKEN_FX } from "./fxPresets";
import { EMOTES, MAX_COLORS, MAX_EMOTES, emoteColor, emoteIcon, emoteImg, emoteList, loadColors, saveColors } from "./emotes";
import { createPortal } from "react-dom";

// The bar under a selected token, on the map (like Owlbear Rodeo), plus a rotate handle above it.
// It lives inside the map layer, so it follows the token; "var(--inv)" keeps its size on screen at any zoom.
// GM: everything. A player on their own token: rotate, back to 0°, flip, size, effects and emoticons.
// Pointer presses stop here, so the map does not pan or deselect under the buttons.
// Near the bottom of the screen the two swap places: the bar (and its pop-ups) go above the token,
// the rotate handle below it, so nothing is cut off at the bottom of the map.

const CELL = 40;
const SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
type Member = { id: string; name: string; role: string };
type Patch = { label?: string; color?: string; size?: number; ownerId?: string | null; hp?: number; maxHp?: number; hidden?: boolean; locked?: boolean };

const P = {
  eye: "M12 5C6.5 5 2.7 9.4 1.5 12c1.2 2.6 5 7 10.5 7s9.3-4.4 10.5-7C21.3 9.4 17.5 5 12 5zm0 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  eyeOff: "M3.3 2 2 3.3l3.2 3.2C3.4 7.9 2.2 9.8 1.5 12c1.2 2.6 5 7 10.5 7 1.9 0 3.6-.5 5.1-1.3l3.6 3.6 1.3-1.3L3.3 2zM12 16.5A4.5 4.5 0 0 1 7.5 12c0-.8.2-1.5.6-2.1l1.5 1.5c-.1.2-.1.4-.1.6a2.5 2.5 0 0 0 2.5 2.5c.2 0 .4 0 .6-.1l1.5 1.5c-.6.4-1.3.6-2.1.6zM12 5c5.5 0 9.3 4.4 10.5 7-.6 1.3-1.6 2.8-3 4.1l-3.2-3.2c.1-.3.2-.6.2-.9A4.5 4.5 0 0 0 12 7.5c-.3 0-.6 0-.9.1L8.7 5.3C9.7 5.1 10.8 5 12 5z",
  lock: "M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zm-7-2a2 2 0 0 1 4 0v2h-4V7zm2 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4z",
  unlock: "M17 9H10V7a2 2 0 0 1 4 0h2a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zm-5 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4z",
  up: "M12 7l7 7-1.4 1.4L12 9.8l-5.6 5.6L5 14z",
  down: "M12 17l-7-7 1.4-1.4 5.6 5.6 5.6-5.6L19 10z",
  image: "M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 8a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM5 19l4-5 3 3.5 3-4 4 5.5H5z",
  flip: "M11 2h2v20h-2zM9 6v12L3 12zm6 0l6 6-6 6V6zm2 4.8v2.4L18.2 12 17 10.8z",
  rotate: "M12 4V1L7.5 5.5 12 10V6a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z",
  book: "M4 3h3v18H4zm4 0h3v18H8zm4.4.9 2.9-.8 4.7 17.4-2.9.8z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
  trash: "M6 7h12l-1 14H7L6 7zm3-4h6l1 2h4v2H4V5h4l1-2z",
  sparkle: "M12 2l1.8 5.4L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.6zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9zM5 15l.7 1.8 1.8.7-1.8.7L5 20l-.7-1.8L2.5 17.5l1.8-.7z",
  smile: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm7 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 17.5c2.3 0 4.3-1.4 5.1-3.5H6.9c.8 2.1 2.8 3.5 5.1 3.5z",
  more: "M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
};
const Icon = ({ d, color = "#fff" }: { d: string; color?: string }) => (
  <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden style={{ display: "block", pointerEvents: "none" }}>
    <path d={d} fill={color} fillRule="evenodd" />
  </svg>
);

const btn = (on = false): CSSProperties => ({
  width: 34, height: 34, padding: 0, border: "none", borderRadius: 8, cursor: "pointer", flex: "none",
  display: "inline-flex", alignItems: "center", justifyContent: "center",
  background: on ? "#f1c40f55" : "transparent", color: "#fff",
});
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
// An emoticon, or a colour circle ("color:#rrggbb")
function EmoteGlyph({ id, size }: { id: string; size: number }) {
  const c = emoteColor(id);
  const img = emoteImg(id);
  if (img) return <img src={img} alt="" draggable={false} style={{ width: size * 1.15, height: size * 1.15, display: "block" }} />;
  if (c) return <span style={{ display: "inline-block", width: size, height: size, borderRadius: "50%", background: c, border: "2px solid #fff", boxShadow: "0 0 0 1px #0004" }} />;
  return <span style={{ fontSize: size, lineHeight: 1 }}>{emoteIcon(id)}</span>;
}

function Btn({ title, onClick, on, children, disabled }: { title: string; onClick: () => void; on?: boolean; children: ReactNode; disabled?: boolean }) {
  return (
    <button title={title} aria-label={title} aria-pressed={on} disabled={disabled} onClick={onClick} style={{ ...btn(on), opacity: disabled ? 0.4 : 1 }}>
      {children}
    </button>
  );
}

export function TokenToolbar(props: {
  token: Token; isGm: boolean; inLibrary: boolean; players: Member[]; busy: boolean; transition?: string;
  sheetLink?: ReactNode; // the "Sheet: ..." select (Game.tsx passes <SheetLinkSelect>), GM only
  update: (patch: Patch) => void;
  look: (patch: { rot?: number; flip?: boolean }) => void;
  previewRot: (rot: number) => void; // turn the picture on this screen only, while dragging the handle
  setSize: (size: number) => void; // GM and the token's player
  effects?: TokenFx; // looping effects / aura on this token
  setEffects?: (fx: TokenFx) => void;
  emote?: (id: string) => void; // turn an emoticon on the token on (or off: the same one again)
  activeEmote?: string | string[]; // the emoticons the token shows now (up to 3)
  reorder: (op: "up" | "down") => void;
  pickImage: () => void;
  clearImage: () => void;
  saveToLibrary: () => void;
  remove: () => void;
  close: () => void;
}) {
  const { token: t, isGm } = props;
  const [more, setMore] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [fxOpen, setFxOpen] = useState(false);
  const [emoOpen, setEmoOpen] = useState(false);
  const active = emoteList(props.activeEmote); // the token's emoticons (up to 3)
  const [colors, setColors] = useState<string[]>(loadColors); // the player's own colour circles
  const [pick, setPick] = useState("#3498db");
  const colorTimer = useRef<number | null>(null);
  const drag = useRef<{ cx: number; cy: number; rot: number; last: number } | null>(null);
  useEffect(() => { setMore(false); setConfirmDel(false); setFxOpen(false); setEmoOpen(false); }, [t.id]);

  // ----- above or below the token: checked every frame (the map pans, zooms and the pop-ups open) -----
  const boxRef = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useEffect(() => {
    let raf = 0;
    let frame: HTMLElement | null = null; // the map's visible area (the first parent that clips)
    const frameOf = (el: Element): HTMLElement | null => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p);
        if (o.overflow !== "visible" || o.overflowY !== "visible") return p;
      }
      return null;
    };
    const tick = () => {
      const el = document.querySelector(`[data-token-id="${CSS.escape(t.id)}"]`);
      const box = boxRef.current;
      if (el && box) {
        if (!frame || !frame.contains(el)) frame = frameOf(el);
        const r = el.getBoundingClientRect();
        const top = frame ? Math.max(0, frame.getBoundingClientRect().top) : 0;
        const bottom = frame ? Math.min(window.innerHeight, frame.getBoundingClientRect().bottom) : window.innerHeight;
        const need = box.getBoundingClientRect().height + 40; // the bar + any open pop-up + the name under the token
        const below = bottom - r.bottom;
        const above = r.top - top;
        const next = below < need && above > below;
        setUp((u) => (u === next ? u : next));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [t.id]);

  const side = t.size * CELL;
  const cx = t.x + side / 2;
  const rot = t.rot ?? 0;
  const inv = "var(--inv, 1)";

  // ----- the rotate handle (tokens with a picture) -----
  const angleAt = (e: RPointerEvent, d: NonNullable<typeof drag.current>) => {
    const a = (Math.atan2(e.clientX - d.cx, -(e.clientY - d.cy)) * 180) / Math.PI;
    const step = e.shiftKey ? 1 : 15; // hold Shift for free turning
    return ((Math.round(a / step) * step) % 360 + 360) % 360;
  };
  const onHandleDown = (e: RPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const el = document.querySelector(`[data-token-id="${CSS.escape(t.id)}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, rot, last: rot };
  };
  const onHandleMove = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const a = angleAt(e, d);
    if (a !== d.last) {
      d.last = a;
      props.previewRot(a);
    }
  };
  const onHandleUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.last !== d.rot) props.look({ rot: d.last });
  };

  const canLook = !!t.image;

  return (
    <>
      {canLook && (
        <div
          title="Drag to turn the picture (hold Shift for 1° steps)"
          onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}
          style={{
            position: "absolute", left: cx, top: up ? t.y + side + 26 : t.y, zIndex: 100002, touchAction: "none", cursor: "grab",
            width: 30, height: 30, borderRadius: "50%", background: "#2b2d31ee", boxShadow: "0 2px 6px #0006",
            display: "flex", alignItems: "center", justifyContent: "center",
            transform: up ? `translateX(-50%) scale(${inv})` : `translate(-50%, calc(-100% - 8px * ${inv})) scale(${inv})`,
            transformOrigin: up ? "50% 0" : "50% 100%",
            transition: props.transition,
          }}
        >
          <Icon d={P.rotate} />
        </div>
      )}

      <div
        ref={boxRef}
        onPointerDown={stop} onDoubleClick={stop} onWheel={stop}
        style={{
          position: "absolute", left: cx, top: up ? t.y : t.y + side + 26, zIndex: 100003, width: "max-content",
          transform: up ? `translate(-50%, calc(-100% - 10px * ${inv})) scale(${inv})` : `translateX(-50%) scale(${inv})`,
          transformOrigin: up ? "50% 100%" : "50% 0",
          // above the token the pop-ups open upward, above the bar
          display: "flex", flexDirection: up ? "column-reverse" : "column", alignItems: "center", gap: 6, transition: props.transition,
        }}
      >
        <div
          role="toolbar" aria-label={`Token ${t.label}`}
          style={{
            display: "flex", alignItems: "center", gap: 2, padding: 4, borderRadius: 12, background: "#2b2d31ee",
            boxShadow: "0 3px 12px #0007", flexWrap: "wrap", justifyContent: "center", maxWidth: "calc(100vw - 24px)",
          }}
        >
          {isGm && (
            <>
              <Btn title={t.hidden ? "Hidden from players (click to show)" : "Hide from players"} on={!!t.hidden} onClick={() => props.update({ hidden: !t.hidden })}>
                <Icon d={t.hidden ? P.eyeOff : P.eye} />
              </Btn>
              <Btn title={t.locked ? "Locked: nobody can move it (click to unlock)" : "Lock in place"} on={!!t.locked} onClick={() => props.update({ locked: !t.locked })}>
                <Icon d={t.locked ? P.lock : P.unlock} />
              </Btn>
              <Btn title="Layer: one step down" onClick={() => props.reorder("down")}><Icon d={P.down} /></Btn>
              <Btn title="Layer: one step up" onClick={() => props.reorder("up")}><Icon d={P.up} /></Btn>
              <Btn title={t.image ? "Change picture" : "Add picture"} disabled={props.busy} onClick={props.pickImage}><Icon d={P.image} /></Btn>
            </>
          )}
          {canLook && (
            <>
              <button
                title="Turn 45° clockwise" aria-label="Turn 45 degrees" style={btn()}
                onClick={() => props.look({ rot: rot + 45 })}
              >
                <Icon d={P.rotate} />
              </button>
              <button
                title="Click to turn back to 0°" aria-label="Reset rotation"
                onClick={() => props.look({ rot: 0 })}
                style={{ ...btn(), width: "auto", minWidth: 38, padding: "0 4px", fontSize: 12, fontWeight: 600 }}
              >
                {rot}°
              </button>
              <Btn title="Flip (mirror)" on={!!t.flip} onClick={() => props.look({ flip: !t.flip })}><Icon d={P.flip} /></Btn>
            </>
          )}
          <select
            title="Size (squares)" value={t.size} onChange={(e) => props.setSize(Number(e.target.value))}
            style={{ background: "transparent", color: "#fff", border: "1px solid #fff5", borderRadius: 6, height: 28, fontSize: 12 }}
          >
            {SIZES.map((s) => <option key={s} value={s} style={{ color: "#000" }}>{s}x{s}</option>)}
          </select>
          {props.setEffects && (
            <Btn title="Effects and aura (burning, blessed, 10 ft aura...)" on={fxOpen || !!props.effects} onClick={() => { setFxOpen((v) => !v); setMore(false); setEmoOpen(false); }}>
              <Icon d={P.sparkle} color={props.effects ? "#f1c40f" : "#fff"} />
            </Btn>
          )}
          {props.emote && (
            <Btn title={props.activeEmote ? "Emoticon (on: click it again in the list to turn it off)" : "Emoticon (everyone sees it on the token)"} on={emoOpen} onClick={() => { setEmoOpen((v) => !v); setFxOpen(false); setMore(false); }}>
              {active.length ? <EmoteGlyph id={active[active.length - 1]} size={20} /> : <Icon d={P.smile} />}
            </Btn>
          )}
          {isGm && (
            <>
              <Btn title={props.inLibrary ? "In the library (stays in step)" : "Save to library"} on={props.inLibrary} disabled={props.inLibrary} onClick={props.saveToLibrary}>
                <Icon d={props.inLibrary ? P.check : P.book} />
              </Btn>
              {confirmDel ? (
                <button
                  onClick={() => { setConfirmDel(false); props.remove(); }} onBlur={() => setConfirmDel(false)} autoFocus
                  style={{ ...btn(), width: "auto", padding: "0 8px", background: "#c0392b", fontSize: 12, fontWeight: 600 }}
                >
                  Delete?
                </button>
              ) : (
                <Btn title="Delete token" onClick={() => setConfirmDel(true)}><Icon d={P.trash} color="#ff8a80" /></Btn>
              )}
              <Btn title="More" on={more} onClick={() => { setMore((v) => !v); setFxOpen(false); setEmoOpen(false); }}><Icon d={P.more} /></Btn>
            </>
          )}
        </div>

        {/* Batch 83: 12 per row, so the list fills the box (4 full rows: feelings, conditions, nature & things, talk & gear). */}
        {/* The emoticon list sits at the top left of the screen (next to the menu button), not on the token,
            so it has room to grow. A portal, so the map's zoom does not move it; events still reach this toolbar. */}
        {emoOpen && props.emote && createPortal(
          <div
            role="menu" aria-label="Emoticons"
            onPointerDown={stop} onDoubleClick={stop} onWheel={stop}
            style={{
              position: "fixed", top: 12, left: 64, zIndex: 150000, maxHeight: "calc(100vh - 24px)", overflowY: "auto",
              maxWidth: "calc(100vw - 76px)",
              background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", borderRadius: 10, padding: 6,
              boxShadow: "0 3px 12px #0006", display: "flex", flexDirection: "column", gap: 6,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <b style={{ flex: 1, fontSize: 13, marginLeft: 2 }}>
                {props.token.label}{" "}
                <span style={{ fontWeight: 400, fontSize: 11, color: "var(--vtt-subtext, #777)" }}>
                  {active.length}/{MAX_EMOTES} on · up to {MAX_EMOTES} at once, click one again to take it off
                </span>
              </b>
              <button
                onClick={() => setEmoOpen(false)} aria-label="Close emoticons" title="Close"
                style={{ width: 24, height: 24, padding: 0, borderRadius: "50%", border: "1px solid var(--vtt-border, #bbb)", background: "transparent", color: "inherit", cursor: "pointer", lineHeight: 1 }}
              >
                ✕
              </button>
            </div>
            {[EMOTES.filter((e) => e.safety || e.vote), EMOTES.filter((e) => !e.safety && !e.vote && !e.hidden)].map((group, gi) => (
              <div key={gi}>
                <div style={{ fontSize: 11, color: "var(--vtt-subtext, #777)", margin: "0 2px 3px" }}>
                  {gi === 0 ? (isGm ? "Safety tools and vote (players' ones alert you)" : "Safety tools and vote") : "Emoticons"}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(12, min(36px, calc((100vw - 100px) / 12)))", gap: 4 }}>
                  {group.map((e) => {
                    const on = active.includes(e.id);
                    return (
                      <button
                        key={e.id} role="menuitemcheckbox" aria-checked={on} title={on ? `${e.label} (on: click to turn off)` : e.label} aria-label={e.label}
                        onClick={() => props.emote!(e.id)}
                        style={{
                          width: "100%", aspectRatio: "1 / 1", padding: 0, fontSize: 22, lineHeight: 1, borderRadius: 8, cursor: "pointer",
                          border: on ? "2px solid #f1c40f" : e.safety || e.vote ? "1px solid var(--vtt-border, #ddd)" : "2px solid transparent",
                          background: on ? "#f1c40f33" : "transparent",
                        }}
                      >
                        {e.img ? <img src={e.img} alt="" draggable={false} style={{ width: "78%", height: "78%", display: "block", margin: "auto" }} /> : e.icon}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {/* the player's own colour circles (kept in this browser): pick a colour, Add, then click a circle */}
            <div>
              <div style={{ fontSize: 11, color: "var(--vtt-subtext, #777)", margin: "0 2px 3px" }}>Colour circles</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(12, min(36px, calc((100vw - 100px) / 12)))", gap: 4 }}>
                {colors.map((c) => {
                  const id = `color:${c}`;
                  const on = active.includes(id);
                  return (
                    <span key={c} style={{ position: "relative" }}>
                      <button
                        role="menuitemcheckbox" aria-checked={on} title={on ? "Colour circle (on: click to turn off)" : `Colour circle ${c}`} aria-label={`Colour circle ${c}`}
                        onClick={() => props.emote!(id)}
                        style={{
                          width: "100%", aspectRatio: "1 / 1", padding: 0, borderRadius: 8, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                          border: on ? "2px solid #f1c40f" : "2px solid transparent", background: on ? "#f1c40f33" : "transparent",
                        }}
                      >
                        <EmoteGlyph id={id} size={24} />
                      </button>
                      <button
                        title="Remove this colour" aria-label={`Remove colour ${c}`}
                        onClick={() => setColors((l) => { const n = l.filter((x) => x !== c); saveColors(n); return n; })}
                        style={{ position: "absolute", top: -3, right: -3, width: 15, height: 15, padding: 0, borderRadius: "50%", border: "1px solid #999", background: "#fff", color: "#c0392b", fontSize: 9, lineHeight: 1, cursor: "pointer" }}
                      >
                        ✕
                      </button>
                    </span>
                  );
                })}
                {colors.length < MAX_COLORS && (
                  <span style={{ gridColumn: "span 3", display: "flex", alignItems: "center", gap: 4 }}>
                    <input
                      type="color" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Pick a colour"
                      style={{ width: 34, height: 30, padding: 0, border: "1px solid var(--vtt-border, #bbb)", borderRadius: 6, background: "transparent", cursor: "pointer" }}
                    />
                    <button
                      title="Add this colour as a circle" style={{ fontSize: 12, padding: "3px 8px" }}
                      onClick={() => setColors((l) => { const c = pick.toLowerCase(); const n = l.includes(c) ? l : [...l, c]; saveColors(n); return n; })}
                    >
                      + Add
                    </button>
                  </span>
                )}
              </div>
            </div>
            {active.length > 0 && (
              <button onClick={() => props.emote!("clear")} style={{ alignSelf: "flex-end", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
                Turn off all {active.map((a) => <EmoteGlyph key={a} id={a} size={14} />)}
              </button>
            )}
          </div>,
          document.body,
        )}

        {fxOpen && props.setEffects && (() => {
          const cur: TokenFx = props.effects ?? { list: [] };
          const send = (next: TokenFx) => props.setEffects!(next);
          const toggle = (id: string) => send({ ...cur, list: cur.list.includes(id) ? cur.list.filter((x) => x !== id) : [...cur.list, id] });
          const auraFt = cur.aura?.ft ?? 0;
          const auraColor = cur.aura?.color ?? "#f1c40f";
          return (
            <div
              style={{
                background: "var(--vtt-bg, #fff)", color: "var(--vtt-text, #222)", borderRadius: 10, padding: 10,
                boxShadow: "0 3px 12px #0006", display: "flex", flexDirection: "column", gap: 8, fontSize: 13, width: 260,
              }}
            >
              <div style={{ fontWeight: 600 }}>Effects on {t.label}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {TOKEN_FX.map((f) => {
                  const on = cur.list.includes(f.id);
                  return (
                    <button
                      key={f.id} onClick={() => toggle(f.id)} aria-pressed={on}
                      style={{
                        padding: "3px 8px", borderRadius: 14, cursor: "pointer", color: "inherit", fontSize: 13,
                        border: on ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)", background: on ? "#f1c40f33" : "transparent",
                      }}
                    >
                      {f.icon} {f.label}
                    </button>
                  );
                })}
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                Aura
                <select
                  value={auraFt} onChange={(e) => {
                    const ft = Number(e.target.value);
                    send({ list: cur.list, ...(ft ? { aura: { ft, color: auraColor } } : {}) });
                  }}
                >
                  <option value={0}>None</option>
                  {[5, 10, 15, 20, 30, 60].map((ft) => <option key={ft} value={ft}>{ft} ft</option>)}
                </select>
                <input
                  type="color" value={auraColor} disabled={!auraFt} title="Aura colour" style={{ width: 32, height: 24, padding: 0 }}
                  onChange={(e) => {
                    const color = e.target.value; // sent when the picker rests a moment
                    window.clearTimeout(colorTimer.current ?? undefined);
                    colorTimer.current = window.setTimeout(() => send({ list: cur.list, aura: { ft: auraFt, color } }), 350);
                  }}
                />
              </label>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <button onClick={() => send({ list: [] })} disabled={!props.effects}>Clear all</button>
                <button onClick={() => setFxOpen(false)}>Done</button>
              </div>
            </div>
          );
        })()}

        {isGm && more && (
          <div
            style={{
              background: "#fff", color: "#222", borderRadius: 10, padding: 10, boxShadow: "0 3px 12px #0006",
              display: "flex", flexDirection: "column", gap: 8, fontSize: 13, minWidth: 240,
            }}
          >
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              Name
              <input
                key={t.id + t.label} defaultValue={t.label} maxLength={20} style={{ flex: 1, minWidth: 0 }}
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== t.label) props.update({ label: v }); }}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              />
            </label>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              HP
              <input
                key={`${t.id}hp${t.hp}`} type="number" defaultValue={t.hp} style={{ width: 60 }}
                onBlur={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && !Number.isNaN(v) && v !== t.hp) props.update({ hp: v }); }}
              />
              /
              <input
                key={`${t.id}max${t.maxHp}`} type="number" defaultValue={t.maxHp} disabled={!!t.sheetId} style={{ width: 60 }}
                title={t.sheetId ? "Max HP comes from the character sheet" : undefined}
                onBlur={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && !Number.isNaN(v) && v !== t.maxHp) props.update({ maxHp: v }); }}
              />
            </div>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              Played by
              <select
                value={t.ownerId ?? ""} disabled={!!t.sheetId} style={{ flex: 1, minWidth: 0 }}
                title={t.sheetId ? "The player comes from the character sheet" : undefined}
                onChange={(e) => props.update({ ownerId: e.target.value || null })}
              >
                <option value="">GM (NPC / monster)</option>
                {props.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            {props.sheetLink && <div>{props.sheetLink}</div>}
            <div style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
              {t.image ? <button onClick={props.clearImage}>Remove picture</button> : <span />}
              <button onClick={props.close}>Done</button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
