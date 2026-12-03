import { onClassRequest } from "./classRequest";
import { useOnlyOnePopup } from "./onePopup";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChangeEvent, CSSProperties, PointerEvent } from "react";
import DiceBox from "@3d-dice/dice-box-threejs";
import ChatPanel from "./ChatPanel";
import ChangePassword from "./ChangePassword";
import { EngineSettings, SheetLinkSelect, SheetsPanel, SheetWindowHost } from "./SheetsPanel";
import { LibraryContents } from "./LibraryContents";
import { RollPopup } from "./RollPopup";
import { useSheets } from "./useSheets";
import { prepareMap, prepareThumb, prepareToken, upload } from "./imageUtils";
import { leaveRoom, signOut, socket } from "./socket";
import { RoomInvite } from "./RoomInvite";
import { row } from "./styles";
import { useWeather } from "./useWeather";
import { useTheme } from "./useTheme";
import { useFx } from "./useFx";
import { FxLayer } from "./FxLayer";
import { FxButton, FxHandles } from "./FxButton";
import { AREA_FX, FX_GROUPS, FX_MODES } from "./fxPresets";
import { PanelIcon } from "./PanelIcons";
import { ThemeSettings } from "./ThemeSettings";
import { TokenToolbar } from "./TokenToolbar";
import { EmoteLayer } from "./EmoteLayer";
import { SafetyAlerts } from "./SafetyAlerts";
import { GroupRollButton, GroupRollLayer } from "./GroupRoll";
import { ProfileCardLayer } from "./ProfileCard"; // batch 85
import { TokensList } from "./TokensList";
import { PrefabsList } from "./PrefabsList";
import { WeatherLayer } from "./WeatherLayer";
import { WeatherButton } from "./WeatherButton";
import { useMapNotes } from "./useMapNotes";
import { MapNotesLayer } from "./MapNotesLayer";
import { MapNotesButton } from "./MapNotesButton";
import type { NoteDraft } from "./NoteIcons";
import { useMapScales } from "./useMapScales";
import { MapScaleRow } from "./MapScaleRow";
import type {
  Drawing, InitEntry, Init, InitiativeState, MapInfo, MapSummary, MapsPayload, Measure, Member, Msg,
  Roll, SavedToken, Tier, TierInfo, Token,
} from "./types";
import { TrashIcon } from "./TrashIcon";


// Colours for the 3D dice: the body in the player's colour, numbers in black or white (whichever reads better)
function diceColors(bg: string) {
  const n = parseInt(bg.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  const fg = lum > 0.6 ? "#000000" : "#ffffff";
  return { name: `player${bg}`, foreground: fg, background: bg, outline: bg, texture: "none", material: "plastic" };
}

// ---------- drawing shapes ----------
type ShapeKind = "polygon" | "square" | "circle" | "triangle" | "line"; // line: batch 84
const SHAPES: { id: ShapeKind; label: string; icon: string }[] = [
  { id: "polygon", label: "Polygon (tap the corners)", icon: "M12 2l9 6.5-3.5 11h-11L3 8.5z" },
  { id: "square", label: "Square (cube): press on one side, drag toward where it grows", icon: "M4 4h16v16H4z" },
  { id: "circle", label: "Circle: press on the centre, drag out to the radius", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
  { id: "triangle", label: "Triangle (cone): press on the tip, drag where it points", icon: "M3 12L21 3v18z" },
  { id: "line", label: "Line: set its width in feet, press where it starts, drag where it goes", icon: "M2.5 18.4L18.4 2.5l3.1 3.1L5.6 21.5z" },
];
// The corners of a shape that starts at (ax, ay) and is dragged to (bx, by), like a spell area:
//   circle: centre (ax, ay), radius = the drag. square: (ax, ay) is the middle of one side, it grows toward the drag.
//   triangle: a cone, tip at (ax, ay), pointing at the drag, as wide at its end as it is long.
//   line (batch 84): starts at (ax, ay), as long as the drag, lineW pixels wide.
function shapePoints(kind: ShapeKind, ax: number, ay: number, bx: number, by: number, _free = false, lineW = CELL): [number, number][] {
  void _free;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1) return [];
  const ux = (bx - ax) / len, uy = (by - ay) / len; // along the drag
  const px = -uy, py = ux; // across it
  const pt = (along: number, across: number): [number, number] => [r1(ax + ux * along + px * across), r1(ay + uy * along + py * across)];
  if (kind === "circle") {
    return Array.from({ length: 48 }, (_, k) => {
      const t = (k / 48) * Math.PI * 2;
      return [r1(ax + len * Math.cos(t)), r1(ay + len * Math.sin(t))] as [number, number];
    });
  }
  if (kind === "square") return [pt(0, -len / 2), pt(len, -len / 2), pt(len, len / 2), pt(0, len / 2)];
  if (kind === "line") return [pt(0, -lineW / 2), pt(len, -lineW / 2), pt(len, lineW / 2), pt(0, lineW / 2)];
  return [pt(0, 0), pt(len, -len / 2), pt(len, len / 2)];
}
// Where the drag ends: with snapping, the length is a whole number of squares (at least one)
function shapeEnd(ax: number, ay: number, bx: number, by: number, snap: boolean): { x: number; y: number } {
  const len = Math.hypot(bx - ax, by - ay);
  if (!snap || len < 1) return { x: bx, y: by };
  const k = Math.max(CELL, Math.round(len / CELL) * CELL) / len;
  return { x: ax + (bx - ax) * k, y: ay + (by - ay) * k };
}

type DiceBoxLike = {
  roll: (notation: string) => Promise<unknown>;
  initialize?: () => Promise<unknown>;
  clearDice?: () => void;
  updateConfig?: (o: Record<string, unknown>) => unknown; // dice colours
};
type TokenPatch = {
  label?: string; color?: string; size?: number; ownerId?: string | null;
  hp?: number; maxHp?: number; hidden?: boolean; locked?: boolean;
};
type View = { x: number; y: number; z: number }; // pan in screen px, zoom factor
type Pt = { x: number; y: number };
type Dims = { w: number; h: number };
type Tab = "token" | "chat" | "initiative" | "tokens" | "library" | "invite" | "settings" | "sheets";
type Tool = "none" | "line" | "circle" | "range";
// A measurement on the map, in map pixels. A range ruler is centered on a token (it follows it) or on a point.
type Ruler = { kind: "line" | "circle" | "range"; ax: number; ay: number; bx: number; by: number; tokenId?: string };
type PingEvent = { id: string; x: number; y: number; name: string; gm: boolean };
type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean; tap?: string; poly?: boolean; pinged?: boolean; note?: string; place?: boolean; fxPlace?: boolean; fxId?: string }
  | { kind: "drawing"; id: string; sx: number; sy: number; ox: number; oy: number; orig: [number, number][]; moved: boolean }
  | { kind: "token"; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean }
  | { kind: "pinch"; dist: number; z: number; mapX: number; mapY: number }
  | { kind: "measure"; tool: "line" | "circle" }
  | { kind: "shape"; ax: number; ay: number } // drawing a square, circle or triangle
  | null;
type PanGesture = Extract<NonNullable<Gesture>, { kind: "pan" }>;

const CELL = 40;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const EDGE = 60; // how far past the map edge you can pan
const TAP_SLOP = 6; // movement (px) under which a press counts as a tap
const ROTATE_STEP = 45; // degrees per click of the rotate buttons
const DICE_KEY = "vtt:dice3d";
const SNAP_KEY = "vtt:snap";
const GRID_KEY = "vtt:grid";
const HINT_KEY = "vtt:hint";
const NAMES_KEY = "vtt:names";
const SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const D3_SIDES = [4, 6, 8, 10, 12, 20];
const MAX_3D_DICE = 10;
const PING_HOLD_MS = 3000; // hold this long to ping
const PING_CHARGE_AFTER_MS = 600; // the growing ring shows up after this long
// The three ruler buttons on the map. If your circle picture is named cicle-ruler.webp, change its path here.
const RULER_BUTTONS = [
  { id: "line", label: "Line ruler", src: "/assets/ruler.webp" },
  { id: "circle", label: "Circle ruler", src: "/assets/circle-ruler.webp" },
  { id: "range", label: "Distance ranges (Melee, Very close, Close, Far)", src: "/assets/far-ruler.webp" },
] as const;
const TOOL_HELP = {
  line: "Line ruler: drag on the map. Start or end on a token to snap to it.",
  circle: "Circle ruler: drag outward from the center. Start on a token to center on it.",
  range: "Ranges: tap a token (or any spot) to show Melee, Very close, Close and Far.",
} as const;
const TIER_NAMES: Record<Tier, string> = { free: "Free", basic: "Basic", pro: "Pro", master: "Master" };
const fmtMb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const PANEL_W = 460; // width of the side panel on laptop screens

const floating: CSSProperties = {
  background: "var(--vtt-bg, #fff)", border: "1px solid var(--vtt-border, #bbb)", color: "var(--vtt-text, #222)",
  borderRadius: 10, boxShadow: "0 6px 24px #0005",
};
const TAB_ICONS: Record<Tab, { src: string; label: string }> = {
  token: { src: "/assets/user.webp", label: "My token" },
  chat: { src: "/assets/chat.webp", label: "Chat" },
  tokens: { src: "/assets/user.webp", label: "Tokens" },
  invite: { src: "/assets/invitelink.webp", label: "Room link & players" },
  settings: { src: "/assets/gearsettings.webp", label: "Settings" },
  library: { src: "/assets/library.svg", label: "Maps & prefabs" },
  initiative: { src: "/assets/sword.webp", label: "Initiative" },
    sheets: { src: "/assets/sheet.svg", label: "Character sheets" },
};

// The action buttons shown for a selected token. What each one does comes later.
const TOKEN_ACTIONS = [
  { id: "sword", label: "Melee Attack", src: "/assets/sword.webp" },
  { id: "bow", label: "Ranged Attack", src: "/assets/bowarrow.webp" },
  { id: "spell", label: "Spellbook", src: "/assets/spellbook.webp" },
  { id: "potion", label: "Potion", src: "/assets/potionbottle.webp" },
] as const;
type ActionId = (typeof TOKEN_ACTIONS)[number]["id"];
// Ammo for the Ranged Attack. The pictures point up; size is in map pixels.
const AMMO_TYPES = [
  { id: "arrow", label: "Arrow / Bolts", src: "/assets/arrowbolt.webp", size: 56 },
  { id: "gun", label: "Gun Ammo", src: "/assets/gunammo.webp", size: 22 },
] as const;
type AmmoId = (typeof AMMO_TYPES)[number]["id"];

// A temporary ammo token in flight (never saved; it only exists on screen)
type Shot = {
  id: string; ammo: AmmoId; sx: number; sy: number; ex: number; ey: number;
  angle: number; ms: number; go: boolean;
};

// A tab shown as an icon only. The name appears as a tooltip.
function IconTab({
  id, variant, size, active, badge, stretch, onClick,
}: {
  id: Tab; variant: "tab" | "dock"; size: number; active?: boolean; badge?: number; stretch?: boolean;
  onClick: () => void;
}) {
  const t = TAB_ICONS[id];
  const base: CSSProperties = {
    position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center",
    padding: 0, cursor: "pointer",
  };
  const style: CSSProperties =
    variant === "dock"
      ? { ...base, ...floating, width: size + 20, height: size + 20, borderRadius: "50%" }
      : {
          ...base, height: size + 16, border: "none",
          ...(stretch ? { flex: 1, minWidth: 0 } : { width: size + 22 }),
          borderBottom: active ? "3px solid var(--vtt-text, #222)" : "3px solid transparent", color: "var(--vtt-text, #222)",
          borderRadius: "6px 6px 0 0", background: active ? "color-mix(in srgb, var(--vtt-text, #222) 12%, transparent)" : "transparent",
        };
  return (
    <button onClick={onClick} title={t.label} aria-label={t.label} style={style}>
      <PanelIcon id={id} size={size} />
      {badge ? (
        <span
          style={{
            position: "absolute", top: 0, right: 0, background: "#e74c3c", color: "#fff", borderRadius: 9,
            fontSize: 10, minWidth: 16, height: 16, lineHeight: "16px", textAlign: "center",
          }}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}

// Find: centers the map on a token. Shown as an icon to save space.
// Small icon buttons of the map cards (eye = open for the GM, star = the players' map)
const EYE = "M12 5C6.5 5 2.7 9.4 1.5 12c1.2 2.6 5 7 10.5 7s9.3-4.4 10.5-7C21.3 9.4 17.5 5 12 5zm0 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z";
const STAR = "M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.1l-6.1 3.5 1.4-6.8-5.1-4.7 6.9-.8z";
const STAR_OUTLINE = "M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.1l-6.1 3.5 1.4-6.8-5.1-4.7 6.9-.8zm0 4.6l-1.6 3.5-3.8.4 2.8 2.6-.8 3.7L12 14.9l3.4 1.9-.8-3.7 2.8-2.6-3.8-.4z";
const SHOW_PREFABS = false; // the Prefabs list in the Library tab is hidden for now (set true to show it again)
const mapIconBtn: CSSProperties = {
  width: 32, height: 28, padding: 0, cursor: "pointer", boxSizing: "border-box", borderRadius: 4,
  display: "inline-flex", alignItems: "center", justifyContent: "center",
};
function MapIcon({ d, color }: { d: string; color: string }) {
  return (
    <svg viewBox="0 0 24 24" width={18} height={18} aria-hidden style={{ pointerEvents: "none" }}>
      <path d={d} fill={color} fillRule="evenodd" />
    </svg>
  );
}

function FindButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="Find token"
      aria-label="Find token"
      style={{
        padding: 3, width: 30, height: 28, cursor: "pointer",
        display: "inline-flex", alignItems: "center", justifyContent: "center",
      }}
    >
      <img
        src="/assets/findtoken.webp" alt="" width={20} height={20} draggable={false}
        style={{ mixBlendMode: "multiply", pointerEvents: "none" }}
      />
    </button>
  );
}

function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v !== "off";
  } catch {
    return fallback;
  }
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const clampZoom = (z: number) => clamp(z, MIN_ZOOM, MAX_ZOOM);

const clampPos = (d: Dims, size: number, x: number, y: number): Pt => ({
  x: clamp(x, 0, d.w - size * CELL),
  y: clamp(y, 0, d.h - size * CELL),
});

const snapPos = (d: Dims, size: number, x: number, y: number): Pt =>
  clampPos(d, size, Math.round(x / CELL) * CELL, Math.round(y / CELL) * CELL);

// Keeps the map from being dragged out of sight; centers it when zoomed far out
function constrain(v: View, w: number, h: number, d: Dims): View {
  const fix = (pos: number, mapSize: number, viewSize: number) => {
    const s = mapSize * v.z;
        if (s <= viewSize) return Math.min(viewSize - s, Math.max(0, pos)); // fits: drag it anywhere across the screen
    return Math.min(EDGE, Math.max(viewSize - s - EDGE, pos));
  };
  return { x: fix(v.x, d.w, w), y: fix(v.y, d.h, h), z: v.z };
}

// Map size for a number of squares across, keeping the picture's shape
function sizeFor(squares: number, aspect: number): Dims {
  let w = clamp(Math.round(squares) || 50, 10, 100) * CELL;
  let h = Math.round(w * aspect);
  if (h > 4000) {
    h = 4000;
    w = Math.round(h / aspect);
  }
  if (h < 400) {
    h = 400;
    w = Math.round(h / aspect);
  }
  return { w, h };
}

// True on phone-sized screens
function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 700px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 700px)");
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

const toastText = (m: Msg) =>
  m.kind === "action"
    ? m.text ?? ""
    : m.kind === "roll" && m.roll
      ? `${m.fromName} rolled ${m.roll.label ? m.roll.label + " " : ""}${m.roll.formula} = ${m.roll.total}`
      : `${m.fromName}${m.to ? " (whisper)" : ""}: ${m.text ?? ""}`;

export default function Game({ init }: { init: Init }) {
  const { me } = init;
  const isGm = me.role === "gm";
  const narrow = useNarrow();

  const [tokens, setTokens] = useState<Record<string, Token>>(init.tokens);
  const [map, setMap] = useState<MapInfo>(init.map);
  const [members, setMembers] = useState<Member[]>(init.members);
  const [messages, setMessages] = useState<Msg[]>(init.messages);
  const [newLabel, setNewLabel] = useState("");
  const [newSize, setNewSize] = useState(1);
  const [newOwner, setNewOwner] = useState("");
  const [newHp, setNewHp] = useState(10);
  const [newHidden, setNewHidden] = useState(false);
  const [squaresDraft, setSquaresDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [dice3d, setDice3d] = useState(() => loadFlag(DICE_KEY, true));
  const [snap, setSnap] = useState(() => loadFlag(SNAP_KEY, true));
  const [showGrid, setShowGrid] = useState(() => loadFlag(GRID_KEY, true));
  const [showNames, setShowNames] = useState(() => loadFlag(NAMES_KEY, false));

  // panel and menu
  const sheets = useSheets(); // the game engine of this table and the character sheets
  const mapScales = useMapScales(); // feet per square of every map
  const weather = useWeather(); // rain, snow... of the open map
  const theme = useTheme(); // window colours of this table (GM: Settings)
  const notes = useMapNotes(); // notes of the open map
  const fx = useFx(); // particle effects: spell areas, token effects, map effects
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null); // GM: a note waiting for its spot on the map
  const [open, setOpen] = useState(isGm); // GM starts with the panel open, players with it closed
  const [dockOpen, setDockOpen] = useState(false); // phones: the tab menu button is fanned out
  const [tab, setTab] = useState<Tab>(isGm ? "tokens" : "token");
  const [menuOpen, setMenuOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [action, setAction] = useState<{ tokenId: string; id: ActionId } | null>(null);
  const [picker, setPicker] = useState<{ sourceId: string; actionId: ActionId; ammo?: AmmoId } | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [shaking, setShaking] = useState<Record<string, boolean>>({}); // tokens that are shaking from a hit
  const [rollPopup, setRollPopup] = useState<{ id: string; who: string; roll: Roll; note: string } | null>(null);
  const popupTimer = useRef<number | undefined>(undefined);
  const [lastOwn, setLastOwn] = useState(-1); // which of my tokens "My token" went to last
    // GM library: maps and saved tokens
  const [maps, setMaps] = useState<MapSummary[]>(init.maps ?? []);
  const [activeMapId, setActiveMapId] = useState(init.activeMapId ?? "");
  // the map the players are on (the GM can have another map open to prepare it)
  const [playerMapId, setPlayerMapId] = useState<string>((init as { playerMapId?: string }).playerMapId ?? init.activeMapId ?? "");
  const [tier, setTier] = useState<TierInfo | null>(init.tier ?? null);
  const [library, setLibrary] = useState<SavedToken[]>(init.library ?? []);
  const [newMapName, setNewMapName] = useState("");
  const [libNote, setLibNote] = useState("");
  const libTimer = useRef<number | undefined>(undefined);
    // Initiative tracker
  const [initiative, setInitiative] = useState<InitiativeState>(init.initiative);
  const [initDismissed, setInitDismissed] = useState(0); // start time of the roll popup the player closed
  const [initAddId, setInitAddId] = useState("");
    // Rulers
  const [tool, setTool] = useState<Tool>("none");
  const [lastRuler, setLastRuler] = useState<"line" | "circle" | "range">("line"); // the Ruler button turns this one on
  const [ruler, setRuler] = useState<Ruler | null>(null);
  const [measure, setMeasure] = useState<Measure>(init.measure);
  const [measureDraft, setMeasureDraft] = useState<Partial<Record<keyof Measure, string>>>({});
  const [measureNote, setMeasureNote] = useState("");
  const [diceOpen, setDiceOpen] = useState(false); // the floating dice pad
    // Polygon drawings
  const [drawings, setDrawings] = useState<Drawing[]>(init.drawings);
  const [polyMode, setPolyMode] = useState(false); // GM: drawing a polygon
  const [polyPoints, setPolyPoints] = useState<[number, number][]>([]);
  // only one tool pop-up open at a time (notes, map effects, weather: their own buttons)
  useOnlyOnePopup("draw", polyMode, () => { setPolyMode(false); setPolyPoints([]); });
  useOnlyOnePopup("dice", diceOpen, () => setDiceOpen(false));
  useOnlyOnePopup("menu", menuOpen, () => setMenuOpen(false));
  const [polyStroke, setPolyStroke] = useState("#c0392b");
  const [polyFill, setPolyFill] = useState("#e74c3c");
  const [polyOpacity, setPolyOpacity] = useState(60); // fill opacity in %, 0 = no fill
  const [polyFx, setPolyFx] = useState(""); // spell effect of new shapes ("" = none)
  const [polyFxMode, setPolyFxMode] = useState("burst");
  const [polyShape, setPolyShape] = useState<ShapeKind>("polygon"); // what a drag / taps draw
  const [lineFt, setLineFt] = useState(5); // batch 84: width of a Line shape, in feet
  const lineW = () => (Math.max(1, lineFt) / (measure.ftPerSquare > 0 ? measure.ftPerSquare : 5)) * CELL; // in map pixels
  const [shapeDraft, setShapeDraft] = useState<{ ax: number; ay: number; bx: number; by: number; free: boolean } | null>(null);
  const [polyNoStroke, setPolyNoStroke] = useState(false); // transparent border
  const [polyNoFill, setPolyNoFill] = useState(false); // transparent fill (never both)
  const [selectedDrawing, setSelectedDrawing] = useState<string | null>(null);
    // Cursor pings
  const [pings, setPings] = useState<PingEvent[]>([]);
  const [charge, setCharge] = useState<{ x: number; y: number } | null>(null); // the growing ring while holding

  const [newSave, setNewSave] = useState(true); // also save new tokens to the library
  const [newSheet, setNewSheet] = useState(true); // also create a character sheet for the new token
  const [thumbTick, setThumbTick] = useState(0);
  const thumbsTried = useRef(new Set<string>());
  const thumbBusy = useRef(false);
  const [tweens, setTweens] = useState<Record<string, number>>({}); // token id -> glide time in ms
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [toast, setToast] = useState<Msg | null>(null);
  const [hint, setHint] = useState(() => !isGm && loadFlag(HINT_KEY, true));

  const viewportRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<HTMLSpanElement | null>(null);
  const mapFileRef = useRef<HTMLInputElement>(null);
  const tokenFileRef = useRef<HTMLInputElement>(null);
  const tokenUploadId = useRef<string | null>(null);
  const mapUploadId = useRef<string | null>(null); // which map the picture file picker is for
  const view = useRef<View>({ x: 20, y: 20, z: 1 });
  const dims = useRef<Dims>({ w: init.map.w, h: init.map.h });
  const lastImage = useRef(init.map.image);
  const pointers = useRef(new Map<number, Pt>());
  const gesture = useRef<Gesture>(null);
  const dragPos = useRef<Pt | null>(null);
  const lastEmit = useRef(0);
  const dragPoly = useRef<[number, number][] | null>(null); // where a dragged drawing is now
  const pingTimer = useRef<number | undefined>(undefined);
  const chargeTimer = useRef<number | undefined>(undefined);
  const panToRef = useRef<(x: number, y: number) => void>(() => {});
  const lastTap = useRef<{ id: string; t: number } | null>(null); // for double-click detection on tokens
  const chatVisible = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);

  const diceRef = useRef<DiceBoxLike | null>(null);
  const dice3dRef = useRef(dice3d);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const clearTimer = useRef<number | undefined>(undefined);

  const players = members.filter((m) => m.role === "player");
  // Each player has a colour (the GM picks it in the Invite tab): the ring of their tokens and their 3D dice
  const memberColor = (id: string) => members.find((m) => m.id === id)?.color ?? "#ffffff";
  const membersRef = useRef(members);
  membersRef.current = members;
  const mine = Object.values(tokens).find((t) => t.ownerId === me.id);
  const ownTokens = Object.values(tokens).filter((t) => t.ownerId === me.id);
  const ownerName = (id: string | null) => (id === null ? "GM" : members.find((m) => m.id === id)?.name ?? "?");
  // Lowest layer first, so higher layers are drawn on top
  const byLayer = [...Object.values(tokens)].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));

  // a sheet's "Select class" / "Level up": show the Library tab (its class browser takes the request)
  useEffect(() => onClassRequest(() => { setTab("library"); setOpen(true); }), []);

  // ---------- panel ----------
  const openTab = (t: Tab) => {
    setTab(t);
    setOpen(true);
    setMenuOpen(false);
    if (t === "chat") {
      setUnread(0);
      setToast(null);
    }
    if (hint) {
      setHint(false);
      try {
        localStorage.setItem(HINT_KEY, "off");
      } catch {
        /* ignore */
      }
    }
  };

    // The Sheets tab only exists when a game engine is chosen in Settings
  const hasSheets = sheets.engine !== "default";
  const sheetsTab: Tab[] = hasSheets ? ["sheets"] : [];
  const tabs: Tab[] = isGm
    ? ["chat", "initiative", "tokens", "library", "invite", "settings"] // sheets are in the Tokens tab
   : ["token", ...sheetsTab, ...(hasSheets ? (["library"] as Tab[]) : []), "chat", "initiative"];


  // If the engine is switched back to Default while the Sheets tab is open, go to the tokens
  useEffect(() => {
    if ((tab === "sheets" || (tab === "library" && !isGm)) && !hasSheets) setTab(isGm ? "tokens" : "token");
    if (!isGm && tab === "settings") setTab("token"); // players have no Settings tab
    if (isGm && tab === "sheets") setTab("tokens"); // the GM finds sheets in the Tokens tab

  }, [tab, hasSheets, isGm]);

  useEffect(() => {
    chatVisible.current = open && tab === "chat";
  }, [open, tab]);

  // The map is full screen, so the page itself must not scroll
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Bring the selected token's card into view
  useEffect(() => {
    if (!open || !selectedId) return;
    document.getElementById(`tok-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, open, tab]);

  // ---------- view (pan and zoom) ----------
  // The transform is written straight to the DOM so panning stays smooth
  const applyView = useCallback((next: View) => {
    const vp = viewportRef.current;
    const v = vp ? constrain(next, vp.clientWidth, vp.clientHeight, dims.current) : next;
    view.current = v;
    if (layerRef.current) {
      layerRef.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
      layerRef.current.style.setProperty("--inv", String(1 / v.z)); // ruler lines and labels keep their on-screen size
    }
    if (zoomRef.current) zoomRef.current.textContent = `${Math.round(v.z * 100)}%`;
  }, []);

  // Zoom while keeping the screen point (cx, cy) fixed
  const zoomAt = useCallback(
    (cx: number, cy: number, nextZ: number) => {
      const v = view.current;
      const z = clampZoom(nextZ);
      const mx = (cx - v.x) / v.z;
      const my = (cy - v.y) / v.z;
      applyView({ x: cx - mx * z, y: cy - my * z, z });
    },
    [applyView]
  );

  const vpSize = () => {
    const vp = viewportRef.current;
    return { w: vp?.clientWidth ?? 600, h: vp?.clientHeight ?? 400 };
  };

  const fitMap = useCallback(() => {
    const vp = viewportRef.current;
    const w = vp?.clientWidth ?? 600;
    const h = vp?.clientHeight ?? 400;
    const d = dims.current;
    const z = clampZoom(Math.min(w / d.w, h / d.h));
    applyView({ x: (w - d.w * z) / 2, y: (h - d.h * z) / 2, z });
  }, [applyView]);

  const zoomBy = (f: number) => {
    const { w, h } = vpSize();
    zoomAt(w / 2, h / 2, view.current.z * f);
  };
  const resetZoom = () => {
    const { w, h } = vpSize();
    zoomAt(w / 2, h / 2, 1);
  };
  const centerOn = (t: Token) => {
    const { w, h } = vpSize();
    const z = Math.max(view.current.z, 0.6);
    const cx = t.x + (t.size * CELL) / 2;
    const cy = t.y + (t.size * CELL) / 2;
    applyView({ x: w / 2 - cx * z, y: h / 2 - cy * z, z });
  };
  // Character sheets: which token of the open map follows a sheet, and "Find token" for it
  const tokenOfSheet = (sheetId: string) => Object.values(tokens).find((t) => t.sheetId === sheetId)?.id;
  const findSheetToken = (id: string) => {
    const t = tokens[id];
    if (!t) return;
    setSelectedId(id);
    centerOn(t);
  };

  // Starting view: your own token, else the whole map if it has a picture, else the top-left
  useEffect(() => {
    const vp = viewportRef.current;
    const own = Object.values(init.tokens).find((t) => t.ownerId === init.me.id);
    if (vp && own) {
      const cx = own.x + (own.size * CELL) / 2;
      const cy = own.y + (own.size * CELL) / 2;
      applyView({ x: vp.clientWidth / 2 - cx, y: vp.clientHeight / 2 - cy, z: 1 });
    } else if (init.map.image) {
      fitMap();
    } else {
      applyView({ x: 20, y: 20, z: 1 });
    }
  }, [applyView, fitMap, init]);

  // Mouse wheel / trackpad pinch zoom (needs a non-passive listener to stop page scrolling)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(e.clientX - r.left - el.clientLeft, e.clientY - r.top - el.clientTop, view.current.z * Math.exp(-dy * 0.0015));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // ---------- settings saved per browser ----------
  useEffect(() => {
    dice3dRef.current = dice3d;
    try {
      localStorage.setItem(DICE_KEY, dice3d ? "on" : "off");
    } catch {
      /* ignore */
    }
  }, [dice3d]);

  useEffect(() => {
    try {
      localStorage.setItem(SNAP_KEY, snap ? "on" : "off");
      localStorage.setItem(GRID_KEY, showGrid ? "on" : "off");
      localStorage.setItem(NAMES_KEY, showNames ? "on" : "off");
    } catch {
      /* ignore */
    }
  }, [snap, showGrid, showNames]);

  // ---------- 3D dice layer ----------
  useEffect(() => {
    let cancelled = false;
    const layer = document.getElementById("dice-layer");
    (async () => {
      try {
                // Smaller dice on phones (baseScale is the dice size, 100 = normal)
        const small = window.matchMedia("(max-width: 700px)").matches;
        const box: DiceBoxLike = new DiceBox("#dice-layer", {
          sounds: false, theme_colorset: "white", baseScale: small ? 50 : 100,
        });
        if (typeof box.initialize === "function") await box.initialize();
        if (!cancelled) diceRef.current = box;
      } catch (err) {
        console.warn("3D dice unavailable, using text log only", err);
      }
    })();
    return () => {
      cancelled = true;
      diceRef.current = null;
      layer?.replaceChildren();
    };
  }, []);

  // GM: make small previews for maps that have a picture but no preview yet (also for older maps)
  useEffect(() => {
    if (!isGm || thumbBusy.current) return;
    const m = maps.find((x) => x.image && !x.thumb && !thumbsTried.current.has(`${x.id}|${x.image}`));
    if (!m || !m.image) return;
    const url = m.image;
    thumbsTried.current.add(`${m.id}|${url}`);
    thumbBusy.current = true;
    (async () => {
      try {
        const blob = await prepareThumb(url);
        await upload("thumb", blob, { mapId: m.id });
      } catch {
        /* the preview just stays empty */
      }
      thumbBusy.current = false;
      setThumbTick((n) => n + 1); // look for the next map without a preview
    })();
  }, [maps, isGm, thumbTick]);
    // Esc: stop the ruler tool and clear the measurement
  const rulerActive = tool !== "none" || !!ruler;
  useEffect(() => {
    if (!rulerActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTool("none");
        setRuler(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rulerActive]);

    // Esc: leave polygon drawing and deselect a drawing
  const polyActive = polyMode || selectedDrawing !== null;
  useEffect(() => {
    if (!polyActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPolyMode(false);
        setPolyPoints([]);
        setSelectedDrawing(null);
        return;
      }
      // Delete / Backspace: delete the selected drawing (not while typing in a box)
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if ((e.key === "Delete" || e.key === "Backspace") && !typing && !polyMode && selectedDrawing) {
        e.preventDefault();
        socket.emit("drawingDelete", { id: selectedDrawing });
        setSelectedDrawing(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [polyActive, polyMode, selectedDrawing]);
  // Esc: stop placing a note
  useEffect(() => {
    if (!noteDraft) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setNoteDraft(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [noteDraft]);

  useEffect(() => {
    panToRef.current = panTo;
  });  
  // ---------- live events ----------
  useEffect(() => {
    socket.on("members", setMembers);
    socket.on("map", (m: MapInfo) => {
      dims.current = { w: m.w, h: m.h };
      setMap(m);
      if (m.image !== lastImage.current) {
        lastImage.current = m.image;
        fitMap(); // a new picture: show the whole map
      } else {
        applyView(view.current); // just resized: keep the current zoom
      }
    });
    const upsert = (t: Token) => setTokens((all) => ({ ...all, [t.id]: t }));
    socket.on("tokenAdded", upsert);
    socket.on("tokenUpdated", upsert);
    socket.on("tokenRemoved", (id: string) =>
      setTokens((all) => {
        const next = { ...all };
        delete next[id];
        return next;
      })
    );
    socket.on("moved", ({ id, x, y }: { id: string; x: number; y: number }) =>
      setTokens((all) => (all[id] ? { ...all, [id]: { ...all[id], x, y } } : all))
    );
        // A token glides to a new spot (for example a melee attack): the same straight-line move on every screen
    socket.on("tween", ({ id, x, y, ms }: { id: string; x: number; y: number; ms: number }) => {
      setTweens((all) => ({ ...all, [id]: ms }));
      setTokens((all) => (all[id] ? { ...all, [id]: { ...all[id], x, y } } : all));
      window.setTimeout(
        () =>
          setTweens((all) => {
            const next = { ...all };
            delete next[id];
            return next;
          }),
        ms + 60
      );
    });
        // A shot flies from one token to another and disappears on impact
    socket.on("projectile", (p: Omit<Shot, "go">) => {
      setShots((all) => [...all, { ...p, go: false }]);
      // Start the flight two frames later so the browser animates it
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() =>
          setShots((all) => all.map((s) => (s.id === p.id ? { ...s, go: true } : s)))
        )
      );
      window.setTimeout(() => setShots((all) => all.filter((s) => s.id !== p.id)), p.ms + 100);
    });
        // The target of an attack shakes a little when the hit lands (its real position does not change)
    socket.on("hit", ({ id, delay }: { id: string; delay: number }) => {
      window.setTimeout(() => {
        setShaking((all) => ({ ...all, [id]: true }));
        window.setTimeout(
          () =>
            setShaking((all) => {
              const next = { ...all };
              delete next[id];
              return next;
            }),
          450
        );
      }, delay + 30);
    });

        // GM library
    socket.on("maps", (d: MapsPayload) => {
      setMaps(d.maps);
      setActiveMapId(d.activeMapId);
      setPlayerMapId((d as { playerMapId?: string }).playerMapId ?? d.activeMapId);
      setTier(d.tier);
    });
    socket.on("library", setLibrary);
    socket.on("initiative", setInitiative);
        socket.on("measure", setMeasure);
    socket.on("chatCleared", () => {
      setMessages([]);
      setUnread(0);
      setToast(null);
      setRollPopup(null);
    });
    // The GM opened another map: everyone gets its picture and tokens
        const onSceneGame = ({ map: m, tokens: t, drawings: dr }: { map: MapInfo; tokens: Record<string, Token>; drawings?: Drawing[] }) => {
        dims.current = { w: m.w, h: m.h };
        lastImage.current = m.image;
        setMap(m);
        setTokens(t);
        setDrawings(dr ?? []);
        setSelectedId(null);
        setSelectedDrawing(null);
        setPolyPoints([]);
        setAction(null);
        setPicker(null);
        setShots([]);
        setShaking({});
        setTweens({});
        setRuler(null);
        fitMap();
      }
    ;
    socket.on("scene", onSceneGame); // batch 81: only this listener is removed below
    socket.on("drawingAdded", (d: Drawing) => setDrawings((all) => [...all, d]));
    socket.on("drawingRemoved", (id: string) => setDrawings((all) => all.filter((d) => d.id !== id)));
    const onDrawingFx = ({ id, fx: f, fxMode }: { id: string; fx: string | null; fxMode: string | null }) =>
      setDrawings((all) => all.map((d) => (d.id === id ? { ...d, fx: f, fxMode } : d)));
    socket.on("drawingFx", onDrawingFx);
    socket.on("drawingMoved", ({ id, points }: { id: string; points: [number, number][] }) =>
      setDrawings((all) => all.map((d) => (d.id === id ? { ...d, points } : d)))
    );
        // A ping: a ripple with the name. Only the GM's ping moves the players' screens.
    // GM: a player drags a token - draw its distance line until 1.5 s after the drop
    socket.on("moveRuler", (p: { tokenId?: string; ax?: number; ay?: number; done?: boolean }) => {
      if (!p || typeof p.tokenId !== "string") return;
      const id = p.tokenId;
      const drop = () => setRemoteRulers((all) => { const n = { ...all }; delete n[id]; return n; });
      window.clearTimeout(remoteRulerTimers.current[id]);
      if (p.done) {
        setRemoteRulers((all) => (all[id] ? { ...all, [id]: { ...all[id], done: true } } : all));
        remoteRulerTimers.current[id] = window.setTimeout(drop, 1500);
      } else if (typeof p.ax === "number" && typeof p.ay === "number") {
        const { ax, ay } = p;
        setRemoteRulers((all) => ({ ...all, [id]: { ax, ay } }));
        remoteRulerTimers.current[id] = window.setTimeout(drop, 30000); // a drag that never ended (lost connection)
      }
    });
    socket.on("pinged", (p: PingEvent) => {
      setPings((all) => [...all, p]);
      window.setTimeout(() => setPings((all) => all.filter((x) => x.id !== p.id)), 2100);
      if (p.gm && !isGm) panToRef.current(p.x, p.y);
    });

    socket.on("chat", (m: Msg) => {
      // Messages are handled one at a time so dice animations do not overlap
      queue.current = queue.current.then(async () => {
        const box = diceRef.current;
        const r = m.kind === "roll" ? m.roll : undefined;
        if (r && dice3dRef.current && box && D3_SIDES.includes(r.sides) && r.rolls.length <= MAX_3D_DICE) {
          try {
            window.clearTimeout(clearTimer.current);
            box.clearDice?.();
            // the dice take the colour of the player who rolled
            const col = membersRef.current.find((x) => x.id === m.fromId)?.color;
            if (col && box.updateConfig) {
              try {
                await box.updateConfig({ theme_customColorset: diceColors(col) });
              } catch (err) {
                console.warn("dice colour not changed", err);
              }
            }
            const notation = `${r.rolls.length}d${r.sides}@${r.rolls.join(",")}`;
            await Promise.race([box.roll(notation), new Promise((res) => setTimeout(res, 6000))]);
            clearTimer.current = window.setTimeout(() => diceRef.current?.clearDice?.(), 3000);
          } catch (err) {
            console.warn("3D roll failed", err);
          }
        }
        setMessages((all) => (all.some((x) => x.id === m.id) ? all : [...all, m].slice(-200)));
                // A roll: show the total in a popup once the dice have settled
        if (m.kind === "roll" && m.roll) {
          const note =
            m.to === null ? "" : m.fromId === me.id && m.to.length === 1 && m.to[0] === me.id ? "secret roll" : "whisper";
          setRollPopup({ id: m.id, who: m.fromName, roll: m.roll, note });
          window.clearTimeout(popupTimer.current);
          popupTimer.current = window.setTimeout(() => setRollPopup(null), 4000);
        }
        // Someone else's message while the chat is not on screen: unread count and a short pop-up
        // (rolls already have their own popup)
        if (m.fromId !== me.id && !chatVisible.current) {
          setUnread((u) => u + 1);
          if (m.kind !== "roll") {
            setToast(m);
            window.clearTimeout(toastTimer.current);
            toastTimer.current = window.setTimeout(() => setToast(null), 6000);
          }
        }
      });
    });
    return () => {
      socket.off("members");
      socket.off("map");
      socket.off("tokenAdded");
      socket.off("tokenUpdated");
      socket.off("tokenRemoved");
      socket.off("moved");
      socket.off("tween");
      socket.off("projectile");
      socket.off("hit");
      socket.off("maps");
      socket.off("library");
      socket.off("initiative");
      socket.off("measure");
      socket.off("chatCleared");
      socket.off("scene", onSceneGame);
      socket.off("drawingAdded");
      socket.off("drawingRemoved");
      socket.off("drawingMoved");
      socket.off("drawingFx", onDrawingFx);
            socket.off("pinged");
      socket.off("moveRuler");
      socket.off("chat");
    };
  }, [applyView, fitMap, me.id, isGm]);

  // ---------- pointer handling: tap, hover, drag token, pan, pinch ----------
  const canMove = (t: Token) => isGm || t.ownerId === me.id;

  // Pointer position relative to the viewport
  const local = (e: PointerEvent<HTMLDivElement>): Pt => {
    const vp = viewportRef.current!;
    const r = vp.getBoundingClientRect();
    return { x: e.clientX - r.left - vp.clientLeft, y: e.clientY - r.top - vp.clientTop };
  };
  const toMap = (p: Pt): Pt => ({
    x: (p.x - view.current.x) / view.current.z,
    y: (p.y - view.current.y) / view.current.z,
  });
    // ---------- rulers ----------
  const tokenCenter = (t: Token): Pt => ({ x: t.x + (t.size * CELL) / 2, y: t.y + (t.size * CELL) / 2 });
  // Moving a token: where its drag started (its centre); the line and distance are drawn to where it is now
  const [moveRuler, setMoveRuler] = useState<{ id: string; ax: number; ay: number; done?: boolean } | null>(null);
  const moveRulerTimer = useRef<number | undefined>(undefined);
  // GM: players' tokens being dragged right now (from the server): where each drag started
  const [remoteRulers, setRemoteRulers] = useState<Record<string, { ax: number; ay: number; done?: boolean }>>({});
  const remoteRulerTimers = useRef<Record<string, number>>({});
  const moveRulerSent = useRef<string | null>(null); // player: the drag the GM was told about

  // With "Snap to grid" on, ruler points go to the middle of a square
  const snapPoint = (m: Pt): Pt => {
    const d = dims.current;
    const x = clamp(m.x, 0, d.w);
    const y = clamp(m.y, 0, d.h);
    if (!snap) return { x, y };
    return {
      x: clamp((Math.floor(x / CELL) + 0.5) * CELL, 0, d.w),
      y: clamp((Math.floor(y / CELL) + 0.5) * CELL, 0, d.h),
    };
  };

  // The token under a screen point (the ruler drawing lets pointer events through)
  const tokenAtPoint = (cx: number, cy: number): Token | undefined => {
    const el = document.elementFromPoint(cx, cy)?.closest("[data-token-id]") as HTMLElement | null;
    return el ? tokens[el.dataset.tokenId ?? ""] : undefined;
  };

    // ---------- polygon drawing (GM) ----------
  const finishPolygon = () => {
    if (polyPoints.length < 3) return;
    socket.emit("drawingAdd", {
      points: polyPoints,
      stroke: polyNoStroke ? null : polyStroke,
      fill: polyNoFill ? null : polyFill,
      opacity: polyOpacity,
      ...(polyFx ? { fx: polyFx, fxMode: polyFxMode } : {}),
    });
    setPolyPoints([]); // drawing mode stays on for the next shape
  };

  // A square, circle or triangle from a drag: a = where the drag started, b = where it is now
  const finishShape = (d: { ax: number; ay: number; bx: number; by: number; free: boolean }) => {
    const pts = shapePoints(polyShape, d.ax, d.ay, d.bx, d.by, d.free, lineW());
    if (pts.length < 3 || Math.hypot(d.bx - d.ax, d.by - d.ay) < 8) return; // a tap, not a drag
    socket.emit("drawingAdd", {
      points: pts,
      stroke: polyNoStroke ? null : polyStroke,
      fill: polyNoFill ? null : polyFill,
      opacity: polyOpacity,
      ...(polyFx ? { fx: polyFx, fxMode: polyFxMode } : {}),
    });
  };

  // A tap adds a corner (snapped to the grid corners if "Snap to grid" is on). Tapping the first corner closes the shape.
  const addPolyPoint = (m: Pt) => {
    const d = dims.current;
    const x = clamp(snap ? Math.round(m.x / CELL) * CELL : m.x, 0, d.w);
    const y = clamp(snap ? Math.round(m.y / CELL) * CELL : m.y, 0, d.h);
    if (polyPoints.length >= 3) {
      const [fx, fy] = polyPoints[0];
      if (Math.hypot(fx - x, fy - y) * view.current.z < 14) {
        finishPolygon();
        return;
      }
    }
    if (polyPoints.length >= 60) return;
    setPolyPoints([...polyPoints, [x, y]]);
  };

    // ---------- cursor ping ----------
  const clearPingTimers = () => {
    window.clearTimeout(pingTimer.current);
    window.clearTimeout(chargeTimer.current);
    setCharge((c) => (c ? null : c));
  };

  // Called when a press on the map starts. Holding still for 3 seconds sends a ping.
  const startPingTimers = (g: PanGesture) => {
    clearPingTimers();
    chargeTimer.current = window.setTimeout(() => {
      if (gesture.current === g && !g.moved) setCharge(toMap({ x: g.sx, y: g.sy }));
    }, PING_CHARGE_AFTER_MS);
    pingTimer.current = window.setTimeout(() => {
      if (gesture.current !== g || g.moved) return; // the finger moved, was lifted, or a pinch started
      g.pinged = true; // the release at the end is not a tap
      setCharge(null);
      const m = toMap({ x: g.sx, y: g.sy });
      socket.emit("ping", { x: m.x, y: m.y });
    }, PING_HOLD_MS);
  };

  // Glide the view so that a map point is in the middle of what the player can see
  const panTo = (mx: number, my: number) => {
    const { w, h } = vpSize();
    let sx = w / 2;
    let sy = h / 2;
    if (open) {
      if (narrow) sy = (h * 0.42) / 2;
      else sx = Math.max(100, (w - (PANEL_W + 12)) / 2);
    }
    const from = view.current;
    const to = { x: sx - mx * from.z, y: sy - my * from.z };
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 350);
      const e = 1 - Math.pow(1 - k, 3);
      applyView({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z });
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    const v = view.current;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    gesture.current = {
      kind: "pinch",
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      z: v.z,
      mapX: (mid.x - v.x) / v.z,
      mapY: (mid.y - v.y) / v.z,
    };
  };

    // A click on a token you control selects it (name and action buttons).
  // A double click or double tap opens its panel.
  const onTokenTap = (id: string) => {
    const now = Date.now();
    const last = lastTap.current;
    if (last && last.id === id && now - last.t < 400) {
      lastTap.current = null;
      setSelectedId(id);
      const sid = tokens[id]?.sheetId;
      if (sid && sheets.sheets[sid]) sheets.openSheet(sid); // a token with a character sheet opens the sheet
      else openTab(isGm ? "tokens" : "token");
    } else {
      lastTap.current = { id, t: now };
      setSelectedId(id);
    }
  };

  // Drop the token: snap it to the grid (if on) and tell everyone the final spot
  const finishToken = () => {
    const g = gesture.current;
    if (!g || g.kind !== "token") return;
    gesture.current = null;
    if (!g.moved) {
      onTokenTap(g.id);
      return;
    }
    const t = tokens[g.id];
    const last = dragPos.current;
    if (!t || !last) return;
    const end = snap ? snapPos(dims.current, t.size, last.x, last.y) : last;
    setTokens((all) => (all[g.id] ? { ...all, [g.id]: { ...all[g.id], x: end.x, y: end.y } } : all));
    socket.emit("move", { id: g.id, x: end.x, y: end.y });
    setMoveRuler((r) => (r && r.id === g.id ? { ...r, done: true } : r));
    if (moveRulerSent.current === g.id) {
      socket.emit("moveRuler", { tokenId: g.id, done: true });
      moveRulerSent.current = null;
    }
    window.clearTimeout(moveRulerTimer.current);
    moveRulerTimer.current = window.setTimeout(() => setMoveRuler(null), 1500);
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (pointers.current.size >= 2) return;
    setMenuOpen(false);
    viewportRef.current!.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);

    if (pointers.current.size === 2) {
      clearPingTimers();
      finishToken();
      startPinch();
      return;
    }
    // Placing a map effect: a tap puts it there, a drag pans the map as usual
    if (fx.draft && isGm) {
      gesture.current = { kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, fxPlace: true };
      return;
    }
    // Placing a note: a tap puts it there, a drag pans the map as usual
    if (noteDraft && isGm) {
      gesture.current = { kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, place: true };
      return;
    }
    // Square / circle / triangle: a drag draws it (hold Shift for a free rectangle / oval / triangle)
    if (polyMode && isGm && polyShape !== "polygon") {
      const a = toMap(p);
      gesture.current = { kind: "shape", ax: a.x, ay: a.y };
      setShapeDraft({ ax: a.x, ay: a.y, bx: a.x, by: a.y, free: false });
      return;
    }
    // Polygon drawing: a tap adds a corner, a drag pans the map as usual
    if (polyMode && isGm) {
      gesture.current = { kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, poly: true };
      return;
    }
    // A ruler tool is on: dragging draws a measurement (hold Shift to pan or move tokens as usual)
    if (tool !== "none" && !e.shiftKey) {
      const t = tokenAtPoint(e.clientX, e.clientY);
      const spot = snapPoint(toMap(p));
      if (tool === "range") {
        // One tap: rings around a token (they follow it) or around a spot
        setRuler(
          t
            ? { kind: "range", tokenId: t.id, ax: 0, ay: 0, bx: 0, by: 0 }
            : { kind: "range", ax: spot.x, ay: spot.y, bx: spot.x, by: spot.y }
        );
        gesture.current = null;
        return;
      }
      const a = t ? tokenCenter(t) : spot;
      setRuler({ kind: tool, ax: a.x, ay: a.y, bx: a.x, by: a.y });
      gesture.current = { kind: "measure", tool };
      return;
    }

    const el = (e.target as HTMLElement).closest("[data-token-id]") as HTMLElement | null;
    const t = el ? tokens[el.dataset.tokenId ?? ""] : undefined;
    if (t) setSelectedId(t.id); // a pressed token keeps its name visible
    if (t && canMove(t) && !t.locked) {
      const m = toMap(p);
      dragPos.current = null;
      gesture.current = { kind: "token", id: t.id, dx: m.x - t.x, dy: m.y - t.y, sx: p.x, sy: p.y, moved: false };
    } else {
      // GM: a tap on a map effect's marker selects it
      const fxEl = isGm ? (e.target as Element).closest("[data-fx-id]") : null;
      if (fxEl) {
        gesture.current = { kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, fxId: fxEl.getAttribute("data-fx-id") ?? undefined };
        return;
      }
      // A tap on a map note shows or hides its text
      const noteEl = (e.target as Element).closest("[data-note-id]");
      if (noteEl) {
        gesture.current = { kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, note: noteEl.getAttribute("data-note-id") ?? undefined };
        return;
      }
      // The GM can press a drawing: a tap selects it, a drag moves it
      const dEl = isGm ? (e.target as Element).closest("[data-drawing-id]") : null;
      const dr = dEl ? drawings.find((x) => x.id === dEl.getAttribute("data-drawing-id")) : undefined;
      if (dr) {
        const m0 = toMap(p);
        gesture.current = { kind: "drawing", id: dr.id, sx: p.x, sy: p.y, ox: m0.x, oy: m0.y, orig: dr.points, moved: false };
        dragPoly.current = null;
        setSelectedDrawing(dr.id);
        notes.deselect(); // only one thing selected at a time
        fx.select(null);
        setSelectedId(null);
        setAction(null);
        return;
      }
      const panGesture: PanGesture = {
        kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, tap: t?.id,
      };
      gesture.current = panGesture;
      startPingTimers(panGesture); // holding still for 3 seconds pings
    }
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    // Mouse hover (no button pressed): remember which token is under the pointer
    if (e.pointerType === "mouse" && e.buttons === 0) {
      const el = (e.target as HTMLElement).closest("[data-token-id]") as HTMLElement | null;
      const id = el?.dataset.tokenId ?? null;
      setHoverId((cur) => (cur === id ? cur : id));
    }
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;

    if (g.kind === "shape") {
      const b = toMap(p);
      const q = shapeEnd(g.ax, g.ay, b.x, b.y, snap);
      setShapeDraft({ ax: g.ax, ay: g.ay, bx: q.x, by: q.y, free: false });
      return;
    }
    if (g.kind === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = clampZoom((g.z * (Math.hypot(a.x - b.x, a.y - b.y) || 1)) / g.dist);
      applyView({ x: mid.x - g.mapX * z, y: mid.y - g.mapY * z, z });
      return;
    }
    if (g.kind === "measure") {
      const t = tokenAtPoint(e.clientX, e.clientY);
      const b = t ? tokenCenter(t) : snapPoint(toMap(p));
      setRuler((r) => (r && r.kind === g.tool ? { ...r, bx: b.x, by: b.y } : r));
      return;
    }
        if (g.kind === "drawing") {
      if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) > TAP_SLOP) g.moved = true;
    if (g.moved) clearPingTimers();
      if (!g.moved) return;
      const m = toMap(p);
      let dx = m.x - g.ox;
      let dy = m.y - g.oy;
      if (snap) {
        dx = Math.round(dx / CELL) * CELL; // moves in whole squares
        dy = Math.round(dy / CELL) * CELL;
      }
      // keep the whole shape inside the map
      const d = dims.current;
      const xs = g.orig.map((q) => q[0]);
      const ys = g.orig.map((q) => q[1]);
            // the shape may hang over the map edge until half of it is outside (its centre stays on the map)
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      dx = clamp(dx, -cx, d.w - cx);
      dy = clamp(dy, -cy, d.h - cy);
      const pts = g.orig.map((q) => [Math.round((q[0] + dx) * 10) / 10, Math.round((q[1] + dy) * 10) / 10] as [number, number]);
      dragPoly.current = pts;
      setDrawings((all) => all.map((x) => (x.id === g.id ? { ...x, points: pts } : x)));
      const now = Date.now();
      if (now - lastEmit.current > 60) {
        lastEmit.current = now;
        socket.emit("drawingMove", { id: g.id, points: pts });
      }
      return;
    }
    if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) > TAP_SLOP) g.moved = true;
    if (!g.moved) return;

    if (g.kind === "pan") {
      applyView({ ...view.current, x: g.vx + (p.x - g.sx), y: g.vy + (p.y - g.sy) });
    } else {
      const t = tokens[g.id];
      if (!t) return;
      const m = toMap(p);
      const pos = clampPos(dims.current, t.size, m.x - g.dx, m.y - g.dy);
      dragPos.current = pos;
      if (!moveRuler || moveRuler.id !== g.id || moveRuler.done) window.clearTimeout(moveRulerTimer.current);
      setMoveRuler((r) => (r && r.id === g.id && !r.done ? r : { id: g.id, ax: t.x + (t.size * CELL) / 2, ay: t.y + (t.size * CELL) / 2 }));
      if (!isGm && moveRulerSent.current !== g.id) {
        moveRulerSent.current = g.id;
        socket.emit("moveRuler", { tokenId: g.id, ax: t.x + (t.size * CELL) / 2, ay: t.y + (t.size * CELL) / 2 });
      }
      setTokens((all) => (all[g.id] ? { ...all, [g.id]: { ...all[g.id], x: pos.x, y: pos.y } } : all));
      const now = Date.now();
      if (now - lastEmit.current > 40) {
        lastEmit.current = now;
        socket.emit("move", { id: g.id, x: pos.x, y: pos.y });
      }
    }
  };

  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    clearPingTimers();
    const g = gesture.current;
    if (g?.kind === "shape") {
      if (shapeDraft) finishShape(shapeDraft);
      setShapeDraft(null);
    } else if (g?.kind === "token") {
      finishToken();
    } else if (g?.kind === "drawing") {
      // Dropped a moved drawing: send its final place
      if (g.moved && dragPoly.current) socket.emit("drawingMove", { id: g.id, points: dragPoly.current });
      dragPoly.current = null;
    } else if (g?.kind === "pinch" && pointers.current.size === 1) {
      // One finger left after a pinch: carry on as a pan without jumping
      const [p] = [...pointers.current.values()];
      gesture.current = { kind: "pan", sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: true };
    } else if (g?.kind === "pan" && !g.moved && !g.pinged) {
      if (g.fxPlace && fx.draft) {
        const at = toMap({ x: g.sx, y: g.sy });
        fx.addEmitter({ ...fx.draft, x: Math.round(at.x), y: Math.round(at.y) });
        fx.setDraft(null);
      } else if (g.fxId) {
        fx.select(g.fxId);
        setSelectedDrawing(null);
        notes.deselect();
      } else if (g.place && noteDraft) {
        const at = toMap({ x: g.sx, y: g.sy });
        notes.add({ ...noteDraft, x: Math.round(at.x), y: Math.round(at.y) });
        setNoteDraft(null);
      } else if (g.note) {
        notes.toggle(g.note);
        setSelectedDrawing(null); // only one thing selected at a time
        fx.select(null);
      } else if (g.poly) {
        addPolyPoint(toMap({ x: g.sx, y: g.sy })); // polygon drawing: a tap adds a corner
      } else if (g.tap) {
        setSelectedId(g.tap); // tap on a token you cannot move: show its name
      } else {
        setSelectedId(null); // tap on empty map
        setAction(null);
        setSelectedDrawing(null);
        if (!isGm) setOpen(false); // players: also closes the panel
      }
    }
    
    if (pointers.current.size === 0) gesture.current = null;
  };

  // ---------- token, map and invite actions ----------
  const update = (id: string, patch: TokenPatch) => {
    setTokens((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
    socket.emit("updateToken", { id, ...patch });
  };

  const setHp = (id: string, hp: number) => {
    setTokens((all) => ({ ...all, [id]: { ...all[id], hp } }));
    socket.emit("setHp", { id, hp });
  };

  // Rotate / flip the picture of a token
  const look = (t: Token, patch: { rot?: number; flip?: boolean }) => {
    const rot = patch.rot === undefined ? undefined : ((Math.round(patch.rot) % 360) + 360) % 360;
    setTokens((all) =>
      all[t.id] ? { ...all, [t.id]: { ...all[t.id], rot: rot ?? all[t.id].rot, flip: patch.flip ?? all[t.id].flip } } : all
    );
    socket.emit("setLook", { id: t.id, rot, flip: patch.flip });
  };

  // New tokens appear in the middle of the part of the map the GM can see
    // Middle of the part of the map the GM can see, for a token of this size
    const spawnPoint = (size: number): Pt => {
      const { w, h } = vpSize();
      let sx = w / 2;
      let sy = h / 2;
      if (open) {
        if (narrow) sy = (h * 0.42) / 2;
        else sx = Math.max(100, (w - (PANEL_W + 12)) / 2);
      }
      const v = view.current;
      const cx = (sx - v.x) / v.z;
      const cy = (sy - v.y) / v.z;
      return snapPos(dims.current, size, cx - (size * CELL) / 2, cy - (size * CELL) / 2);
    };

  const addToken = () => {
    const s = spawnPoint(newSize);
    socket.emit("addToken", {
      label: newLabel, color: "#9e9e9e", size: newSize, ownerId: newOwner || null,
     hp: newHp, maxHp: newHp, x: s.x, y: s.y, hidden: newHidden, save: newSave, sheet: hasSheets && newSheet,
    });
    setNewLabel("");
  };

    // Apply the "squares across" number of one map (the picture keeps its shape)
  const applySquares = (m: MapSummary) => {
    const n = Number(squaresDraft[m.id] ?? Math.round(m.w / CELL));
    socket.emit("setMap", { id: m.id, ...sizeFor(n, m.h / m.w) });
    setSquaresDraft((d) => {
      const next = { ...d };
      delete next[m.id];
      return next;
    });
  };

  const onMapFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const mapId = mapUploadId.current;
    if (!file || !mapId) return;
    setBusy("Uploading map picture...");
    setUploadError("");
    try {
      const p = await prepareMap(file);
      // Guess the grid: most battle maps use about 70 px per square
      const size = sizeFor(Math.round(p.width / 70), p.height / p.width);
      const err = await upload("map", p.blob, { ...size, mapId });
      if (err) {
        setUploadError(err);
      } else {
        setSquaresDraft((d) => {
          const next = { ...d };
          delete next[mapId];
          return next;
        });
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
    setBusy("");
  };

  const onTokenFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const id = tokenUploadId.current;
    if (!file || !id) return;
    setBusy("Uploading token image...");
    setUploadError("");
    try {
      const blob = await prepareToken(file);
      const err = await upload("token", blob, { tokenId: id });
      if (err) setUploadError(err);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
    setBusy("");
  };


  const removePlayer = (id: string, name: string) => {
    if (
      !window.confirm(
        `Remove ${name} from the table?\n\nTheir token(s) stay on the map and go back to you. ` +
          `To stop them joining again, change the room password.`
      )
    ) {
      return;
    }
    socket.emit("removePlayer", { id });
  };

    // ---------- library: maps and saved tokens ----------
  const flash = (text: string) => {
    setLibNote(text);
    window.clearTimeout(libTimer.current);
    libTimer.current = window.setTimeout(() => setLibNote(""), 3500);
  };

  const mapsFull = !!tier && tier.mapCount >= tier.maxMaps;

  const createMap = () => {
    socket.emit("createMap", { name: newMapName }, (r: { ok?: boolean; error?: string }) => {
      if (r?.ok) setNewMapName("");
      else flash(r?.error ?? "Could not add the map");
    });
  };

  const openMap = (m: MapSummary) => {
    if (m.id === activeMapId) return;
    socket.emit("activateMap", m.id);
  };

  // GM: move all players to this map (it opens for the GM too)
  const pullPlayers = (m: MapSummary) => {
    if (!window.confirm(`Move all players to "${m.name}" now?`)) return;
    socket.emit("pullPlayers", m.id);
  };

  const deleteMap = (m: MapSummary) => {
    if (!window.confirm(`Delete the map "${m.name}" with all its tokens and its picture? This cannot be undone.`)) return;
    socket.emit("deleteMap", m.id, (r: { ok?: boolean; error?: string }) => {
      if (!r?.ok) flash(r?.error ?? "Could not delete the map");
    });
  };

  const saveToLibrary = (t: Token) =>
    socket.emit("saveToken", { id: t.id }, (r: { ok?: boolean; error?: string }) =>
      flash(r?.ok ? `"${t.label}" saved to the library` : r?.error ?? "Could not save the token")
    );

  const addFromLibrary = (s: SavedToken) => {
    const p = spawnPoint(s.size);
    socket.emit("libraryAdd", { id: s.id, x: p.x, y: p.y });
    flash(`"${s.label}" added to the map`);
  };

    // GM: delete all chat messages for everyone
  const clearChat = () => {
    if (!window.confirm("Clear the whole chat for everyone? This cannot be undone.")) return;
    socket.emit("clearChat");
  };
    // ---------- initiative ----------
  const startInitiative = () => {
    if (
      initiative.active &&
      !window.confirm("Restart initiative? All values are cleared and the players are asked to roll again.")
    ) {
      return;
    }
    socket.emit("initiativeStart");
  };

  const endInitiative = () => {
    if (!window.confirm("End initiative and clear the list?")) return;
    socket.emit("initiativeEnd");
  };

  // GM: a value typed by hand (empty = no value)
  const setInitValue = (tokenId: string, text: string, current: number | null) => {
    const v = text.trim() === "" ? null : Number(text);
    if (v !== null && Number.isNaN(v)) return;
    if (v !== current) socket.emit("initiativeSet", { tokenId, value: v });
  };

  // Highest first; tokens without a value at the end
    // Highest first (the server decides the order, so ties are the same for everyone). No value: at the end.
  const initRows: InitEntry[] = [
    ...initiative.order
      .map((id) => initiative.entries.find((e) => e.tokenId === id))
      .filter((e): e is InitEntry => !!e && !!tokens[e.tokenId]),
    ...initiative.entries
      .filter((e) => e.value === null && tokens[e.tokenId])
      .sort((a, b) => tokens[a.tokenId].label.localeCompare(tokens[b.tokenId].label)),
  ];
  const turnName = (id: string | null) => (id && tokens[id] ? tokens[id].label : "-");
  // Players: it is the turn of one of their tokens
  const myTurn = initiative.active && !!initiative.current && tokens[initiative.current]?.ownerId === me.id;

  const notInList = Object.values(tokens).filter((t) => !initiative.entries.some((e) => e.tokenId === t.id));
  // Players: their own tokens that still need a roll
  const myPending =
    !isGm && initiative.active
      ? initiative.entries.filter((e) => e.value === null && tokens[e.tokenId]?.ownerId === me.id)
      : [];
  const showInitPopup = myPending.length > 0 && initDismissed !== initiative.startedAt;
    // ---------- ruler drawing ----------
  const ftPerPx = measure.ftPerSquare / CELL;
  // A size that stays the same on screen at any zoom (--inv is 1 / zoom, set on the map layer)
  const sc = (n: number) => `calc(${n}px * var(--inv, 1))`;
  const labelStyle: CSSProperties = {
    fontSize: sc(15), fontWeight: 700, fill: "#1b1b1b", stroke: "#fff", strokeWidth: sc(4),
    paintOrder: "stroke", strokeLinejoin: "round",
  };
  const dot = (x: number, y: number, color: string) => (
    <line x1={x} y1={y} x2={x + 0.01} y2={y} stroke={color} strokeLinecap="round" style={{ strokeWidth: sc(11) }} />
  );

  // A dragged token: start -> now, "30 ft · 6 sq" (a diagonal step counts as one square, as in D&D 5e)
  const moveSvg = (() => {
    // mine, and (GM) the players' drags
    const all: { key: string; id: string; ax: number; ay: number }[] = [];
    if (moveRuler) all.push({ key: "me", id: moveRuler.id, ax: moveRuler.ax, ay: moveRuler.ay });
    if (isGm) for (const [id, r] of Object.entries(remoteRulers)) if (!moveRuler || moveRuler.id !== id) all.push({ key: id, id, ax: r.ax, ay: r.ay });
    const lines = all.map(({ key, id, ax, ay }) => {
      const t = tokens[id];
      if (!t) return null;
      const b = tokenCenter(t);
      const dx = Math.abs(b.x - ax);
      const dy = Math.abs(b.y - ay);
      if (Math.hypot(dx, dy) < CELL / 3) return null;
      const sq = Math.round(Math.max(dx, dy) / CELL);
      const ft = Math.round(sq * measure.ftPerSquare * 10) / 10;
      return (
        <g key={key}>
          <line
            x1={ax} y1={ay} x2={b.x} y2={b.y}
            stroke="#e74c3c" strokeLinecap="round" opacity={0.9} style={{ strokeWidth: sc(3) }}
          />
          {dot(ax, ay, "#e74c3c")}
          <text x={(ax + b.x) / 2} y={(ay + b.y) / 2} dy="-0.7em" textAnchor="middle" style={{ ...labelStyle, fill: "#c0392b" }}>
            {key === "me" ? "" : `${t.label}: `}{ft} ft · {sq} sq
          </text>
        </g>
      );
    }).filter(Boolean);
    return lines.length ? <>{lines}</> : null;
  })();

  const rulerSvg = (() => {
    if (!ruler) return null;

    if (ruler.kind === "line") {
      const len = Math.hypot(ruler.bx - ruler.ax, ruler.by - ruler.ay);
      return (
        <>
          <line
            x1={ruler.ax} y1={ruler.ay} x2={ruler.bx} y2={ruler.by}
            stroke="#d4380d" strokeLinecap="round" style={{ strokeWidth: sc(3) }}
          />
          {dot(ruler.ax, ruler.ay, "#d4380d")}
          {dot(ruler.bx, ruler.by, "#d4380d")}
          <text x={(ruler.ax + ruler.bx) / 2} y={(ruler.ay + ruler.by) / 2} dy="-0.7em" textAnchor="middle" style={labelStyle}>
            {Math.round(len * ftPerPx)} ft ({(len / CELL).toFixed(1)} sq)
          </text>
        </>
      );
    }

    if (ruler.kind === "circle") {
      const rad = Math.hypot(ruler.bx - ruler.ax, ruler.by - ruler.ay);
      return (
        <>
          <circle
            cx={ruler.ax} cy={ruler.ay} r={rad} fill="#3498db" fillOpacity={0.16}
            stroke="#2471a3" style={{ strokeWidth: sc(2.5) }}
          />
          <line
            x1={ruler.ax} y1={ruler.ay} x2={ruler.bx} y2={ruler.by}
            stroke="#2471a3" strokeLinecap="round" style={{ strokeWidth: sc(2) }}
          />
          {dot(ruler.ax, ruler.ay, "#2471a3")}
          <text x={(ruler.ax + ruler.bx) / 2} y={(ruler.ay + ruler.by) / 2} dy="-0.7em" textAnchor="middle" style={labelStyle}>
            {Math.round(rad * ftPerPx)} ft radius
          </text>
        </>
      );
    }

    // Ranges: rings around a token (measured from its edge) or around a spot
    const t = ruler.tokenId ? tokens[ruler.tokenId] : undefined;
    if (ruler.tokenId && !t) return null;
    const c = t ? tokenCenter(t) : { x: ruler.ax, y: ruler.ay };
    const base = t ? (t.size * CELL) / 2 : 0;
    const bands = [
      { name: "Far", ft: measure.far, color: "#e74c3c" },
      { name: "Close", ft: measure.close, color: "#e67e22" },
      { name: "Very close", ft: measure.veryClose, color: "#d4ac0d" },
      { name: "Melee", ft: measure.melee, color: "#27ae60" },
    ];
    return (
      <>
        {bands.map((b) => {
          const r = base + b.ft / ftPerPx;
          return (
            <g key={b.name}>
              <circle cx={c.x} cy={c.y} r={r} fill={b.color} fillOpacity={0.12} stroke={b.color} style={{ strokeWidth: sc(2.5) }} />
              <text x={c.x} y={c.y - r} dy="-0.45em" textAnchor="middle" style={labelStyle}>
                {b.name} {b.ft} ft
              </text>
            </g>
          );
        })}
      </>
    );
  })();

  // GM: Measurement settings
  const mVal = (k: keyof Measure) => measureDraft[k] ?? String(measure[k]);
  const saveMeasure = () => {
    setMeasureNote("");
    socket.emit(
      "setMeasure",
      {
        ftPerSquare: Number(mVal("ftPerSquare")), melee: Number(mVal("melee")), veryClose: Number(mVal("veryClose")),
        close: Number(mVal("close")), far: Number(mVal("far")),
      },
      (r: { ok?: boolean; error?: string }) => {
        if (r?.ok) {
          setMeasureDraft({});
          setMeasureNote("Saved");
        } else {
          setMeasureNote(r?.error ?? "Could not save");
        }
      }
    );
  };
  const hpColor = (t: Token) => {
    const pct = (t.hp ?? 0) / (t.maxHp || 1);
    return pct > 0.5 ? "#2ecc71" : pct > 0.25 ? "#f1c40f" : "#e74c3c";
  };
    // "My token" in the menu: go to my first token, press again for the next one, then back to the first
  const cycleOwnToken = () => {
    if (ownTokens.length === 0) return;
    const next = (lastOwn + 1) % ownTokens.length;
    setLastOwn(next);
    centerOn(ownTokens[next]);
  };


  // Grid lines: a dark and a light line together so they show on any picture
  const gridImage = map.image
    ? "linear-gradient(rgba(0,0,0,.35) 1px, rgba(255,255,255,.3) 1px 2px, transparent 2px), linear-gradient(90deg, rgba(0,0,0,.35) 1px, rgba(255,255,255,.3) 1px 2px, transparent 2px)"
    : "linear-gradient(#0002 1px, transparent 1px), linear-gradient(90deg, #0002 1px, transparent 1px)";

  const status = busy ? (
    <div style={{ fontSize: 13, color: "var(--vtt-subtext, #555)", marginTop: 6 }}>{busy}</div>
  ) : uploadError ? (
    <div style={{ fontSize: 13, color: "#c0392b", marginTop: 6 }}>{uploadError}</div>
  ) : null;

  const hpBar = (t: Token) =>
    t.hp !== undefined && t.maxHp !== undefined ? (
      <div style={{ height: 8, background: "#0002", borderRadius: 4, overflow: "hidden", marginTop: 6 }}>
        <div style={{ width: `${clamp((t.hp / t.maxHp) * 100, 0, 100)}%`, height: "100%", background: hpColor(t) }} />
      </div>
    ) : null;

  // Rotate and flip buttons (only for tokens that have a picture)
  // Rotate (45 degrees at a time), the degree number (click it to turn back to 0) and flip: only for tokens that have a picture
  const lookButtons = (t: Token) =>
    t.image ? (
      <>
        <button onClick={() => look(t, { rot: (t.rot ?? 0) + ROTATE_STEP })} title="Rotate 45° clockwise">↻</button>
        <button
          onClick={() => look(t, { rot: 0 })} title="Click to turn the picture back to 0°"
          style={{ fontSize: 12, minWidth: 40 }}
        >
          {t.rot ?? 0}°
        </button>
        <button onClick={() => look(t, { flip: !t.flip })}>Flip</button>
      </>
    ) : null;
  const lookControls = (t: Token) => (t.image ? <div style={{ ...row, marginTop: 6 }}>{lookButtons(t)}</div> : null);

  const showInfo = (t: Token) => showNames || t.id === hoverId || t.id === selectedId;

  const show = (t: Tab): CSSProperties => ({ display: tab === t ? "block" : "none" });
  const cardStyle = (id: string): CSSProperties => ({
    border: id === selectedId ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #ddd)",
    borderRadius: 8, padding: 10, marginBottom: 8,
  });

  const panelPos: CSSProperties = narrow
    ? { left: 0, right: 0, bottom: 0, height: "58%", borderRadius: "12px 12px 0 0" }
    : { top: 12, right: 12, width: PANEL_W, height: "calc(100% - 24px)" };

  // Action buttons: the GM can use them on any token, a player only on their own
  const selectedToken = selectedId ? tokens[selectedId] : undefined;
  const actionToken = selectedToken && canMove(selectedToken) ? selectedToken : undefined;

    // Smooth glide while a token is being moved by an action
  const tweenCss = (id: string) =>
    tweens[id] ? `left ${tweens[id]}ms ease-in-out, top ${tweens[id]}ms ease-in-out` : undefined;

  const closePicker = () => {
    setPicker(null);
    setAction(null); // cancels the whole process
  };

  const onTokenAction = (id: ActionId) => {
    if (!actionToken) return;
    if (id === "sword" || id === "bow") {
      setAction({ tokenId: actionToken.id, id });
      setPicker({ sourceId: actionToken.id, actionId: id }); // Ranged Attack asks for the ammo first
      return;
    }
    setAction((cur) =>
      cur && cur.tokenId === actionToken.id && cur.id === id ? null : { tokenId: actionToken.id, id }
    );
  };

  // Ranged Attack, step 1: the ammo is chosen, then the target list opens
  const chooseAmmo = (ammo: AmmoId) => setPicker((cur) => (cur ? { ...cur, ammo } : cur));

  // A target was chosen: send it, then clear the screen so the movement or shot can be seen
  const chooseTarget = (target: Token) => {
    if (!picker) return;
    socket.emit("tokenAction", {
      from: picker.sourceId, to: target.id, action: picker.actionId, ammo: picker.ammo,
    });
    setPicker(null);
    setAction(null);
    setSelectedId(null); // hides the action buttons
    setMenuOpen(false);
    setOpen(false); // minimizes the panel
  };

  const pickerSource = picker ? tokens[picker.sourceId] : undefined;
  const pickerAction = picker ? TOKEN_ACTIONS.find((a) => a.id === picker.actionId) : undefined;
  const pickerAmmo = picker && picker.ammo ? AMMO_TYPES.find((a) => a.id === picker.ammo) : undefined;
  const needAmmo = !!picker && picker.actionId === "bow" && !picker.ammo;
  const targets =
    picker && !needAmmo
      ? Object.values(tokens)
          .filter((t) => t.id !== picker.sourceId)
          .sort((a, b) => a.label.localeCompare(b.label))
      : [];

  // Esc closes the popup
  useEffect(() => {
    if (!picker) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPicker(null);
        setAction(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picker]);

  return (
    <div style={{ position: "fixed", inset: 0, overflow: "hidden", fontFamily: "sans-serif", background: "#222" }}>
            <style>{`
        @keyframes vttShake {
          0%, 100% { transform: translate(0, 0); }
          15% { transform: translate(-8%, 3%); }
          30% { transform: translate(8%, -3%); }
          45% { transform: translate(-6%, -2%); }
          60% { transform: translate(6%, 2%); }
          75% { transform: translate(-3%, 0); }
          90% { transform: translate(3%, 0); }
        }
                @keyframes vttRipple {
          0% { transform: translate(-50%, -50%) scale(0.1); opacity: 0; }
          10% { opacity: 0.95; }
          100% { transform: translate(-50%, -50%) scale(1); opacity: 0; }
        }
        @keyframes vttPingLabel {
          0% { opacity: 0; transform: translate(-50%, -50%) scale(0.6); }
          12% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
          80% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
          100% { opacity: 0; transform: translate(-50%, -50%) scale(1); }
        }
        @keyframes vttCharge {
          0% { transform: translate(-50%, -50%) scale(0.25); opacity: 0.25; }
          100% { transform: translate(-50%, -50%) scale(1); opacity: 0.95; }
        }
        @media (prefers-reduced-motion: reduce) {
          [data-token-id] { animation: none !important; }
        }
      `}</style>
      {/* ---------- full screen map ---------- */}
      <div
        ref={viewportRef}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHoverId(null)}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          position: "absolute", inset: 0, overflow: "hidden", background: "#3a3a3a",
                    touchAction: "none", userSelect: "none", cursor: tool !== "none" || polyMode ? "crosshair" : "grab",
          }}
      >
        <div
          ref={layerRef}
          style={{
            position: "absolute", left: 0, top: 0, width: map.w, height: map.h,
            transformOrigin: "0 0", boxShadow: "0 0 0 2px #222",
            background: map.image ? `#bbb url(${map.image}) 0 0 / 100% 100% no-repeat` : "#e8e0cc",
          }}
        >
          {showGrid && (
            <div
              style={{
                position: "absolute", inset: 0, pointerEvents: "none",
                backgroundImage: gridImage, backgroundSize: `${CELL}px ${CELL}px`,
              }}
            />
          )}
          {/* polygons drawn by the GM: solid, under the tokens (batch 88: z-index 0, before the tokens, so a token on a drawing is on top) */}
          {drawings.length > 0 && (
            <svg
              width={map.w} height={map.h}
              style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none", zIndex: 0 }}
            >
              {drawings.map((d) => {
                const pts = d.points.map((q) => `${q[0]},${q[1]}`).join(" ");
                return (
                  <g key={d.id}>
                    {d.id === selectedDrawing && (
                      <polygon
                        points={pts} fill="none" stroke="#f1c40f" strokeLinejoin="round" strokeOpacity={0.9}
                        style={{ strokeWidth: sc(8) }}
                      />
                    )}
                    <polygon
                      points={pts} fill={d.fill ?? "none"} fillOpacity={(d.opacity ?? 100) / 100} stroke={d.stroke ?? "none"}
                      strokeLinejoin="round" style={{ strokeWidth: sc(3) }}
                    />
                    {isGm && (
                      <polygon
                        data-drawing-id={d.id} points={pts} fill={d.fill ? "transparent" : "none"} stroke="transparent"
                        style={{ strokeWidth: sc(16), pointerEvents: d.fill ? "all" : "stroke", cursor: "move" }}
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          )}

          <MapNotesLayer api={notes} sc={sc} />
          <FxLayer
            api={fx} drawings={drawings} tokens={tokens} reduce={weather.reduce} ftPerSquare={measure.ftPerSquare}
            getView={() => ({ ...view.current, w: viewportRef.current?.clientWidth ?? 0, h: viewportRef.current?.clientHeight ?? 0 })}
          />
          {isGm && <FxHandles api={fx} sc={sc} />}
          {/* token pictures, drawn in layer order */}
          {byLayer.map((t) => (
            <div
              key={t.id}
              data-token-id={t.id}
              style={{
                position: "absolute", left: t.x, top: t.y, width: t.size * CELL, height: t.size * CELL,
                zIndex: t.z ?? 0, opacity: t.hidden ? 0.45 : fx.tokenFx[t.id]?.list.includes("invisible") ? 0.6 : 1, cursor: canMove(t) && !t.locked ? "pointer" : "default",
                transition: tweenCss(t.id),
                animation: shaking[t.id] ? "vttShake 0.4s ease-in-out" : undefined,
              }}
            >
              <div
                style={{
                  width: "100%", height: "100%", borderRadius: t.image ? 0 : "50%", boxSizing: "border-box",
                  background: t.image ? `url(${t.image}) center / contain no-repeat` : "#9e9e9e",
                  border: t.image
                    ? "none"
                    : `3px ${t.hidden ? "dashed" : "solid"} ${
                        t.ownerId === null ? "#222" : memberColor(t.ownerId)
                      }`,
                                   outline:
                    initiative.active && t.id === initiative.current
                      ? "4px solid #f1c40f"
                      : initiative.active && t.id === initiative.next
                        ? "3px dashed #3498db"
                        : t.hidden ? "2px dashed #fff" : "none",
                  outlineOffset: 2,
                  boxShadow:
                    initiative.active && t.id === initiative.current ? "0 0 16px 5px rgba(241,196,15,.85)" : undefined,
                  transform: t.image ? `rotate(${t.rot ?? 0}deg) scaleX(${t.flip ? -1 : 1})` : undefined,
                  transition: "transform .15s",
                }}
              />
            </div>
          ))}

          <EmoteLayer tokens={byLayer} emotes={fx.emotes} />

          {/* names and HP bars: only for the hovered / selected token (or all, if chosen) */}
          {byLayer.filter(showInfo).map((t) => (
            <div
              key={`info-${t.id}`}
              style={{
                position: "absolute", left: t.x + (t.size * CELL) / 2, top: t.y + t.size * CELL + 2,
                transform: "translateX(-50%)", zIndex: 100000, pointerEvents: "none",
                display: "flex", flexDirection: "column", alignItems: "center", gap: 2, transition: tweenCss(t.id),
              }}
            >
              <span
                style={{
                  maxWidth: Math.max(t.size * CELL + 40, 80), overflow: "hidden", textOverflow: "ellipsis",
                  whiteSpace: "nowrap", fontSize: 11, fontWeight: 600, color: "#222",
                  background: "#ffffffcc", borderRadius: 4, padding: "0 4px",
                }}
              >
                {t.label}
                {t.hidden ? " (hidden)" : ""}
              </span>
              {t.hp !== undefined && t.maxHp !== undefined && (
                <div
                  style={{
                    width: Math.max(t.size * CELL, 40), height: 6, background: "#0005",
                    border: "1px solid #0008", borderRadius: 3, boxSizing: "border-box", overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${clamp((t.hp / t.maxHp) * 100, 0, 100)}%`,
                      height: "100%", background: hpColor(t),
                    }}
                  />
                </div>
              )}
            </div>
          ))}
          {/* the token toolbar under the selected token (GM: everything; a player: turn / flip their own) */}
          {selectedToken && (isGm || selectedToken.ownerId === me.id) && (
            <TokenToolbar
              token={selectedToken} isGm={isGm} busy={!!busy} players={players} transition={tweenCss(selectedToken.id)}
              inLibrary={library.some((s) => s.fromTokenId === selectedToken.id)}
              sheetLink={hasSheets ? <SheetLinkSelect api={sheets} tokenId={selectedToken.id} sheetId={selectedToken.sheetId} /> : undefined}
              update={(p) => update(selectedToken.id, p)}
              look={(p) => look(selectedToken, p)}
              setSize={(size) => (isGm ? update(selectedToken.id, { size }) : socket.emit("setLook", { id: selectedToken.id, size }))}
              effects={fx.tokenFx[selectedToken.id]}
              setEffects={(e) => fx.setTokenFx(selectedToken.id, e)}
              emote={(e) => fx.setEmote(selectedToken.id, e)}
              activeEmote={fx.emotes[selectedToken.id]}
              previewRot={(rot) => setTokens((all) => (all[selectedToken.id] ? { ...all, [selectedToken.id]: { ...all[selectedToken.id], rot } } : all))}
              reorder={(op) => socket.emit("reorder", { id: selectedToken.id, op })}
              pickImage={() => {
                tokenUploadId.current = selectedToken.id;
                tokenFileRef.current?.click();
              }}
              clearImage={() => socket.emit("clearTokenImage", selectedToken.id)}
              saveToLibrary={() => saveToLibrary(selectedToken)}
              remove={() => {
                socket.emit("removeToken", selectedToken.id);
                setSelectedId(null);
              }}
              close={() => setSelectedId(null)}
            />
          )}
          {/* temporary ammo tokens in flight */}
          {shots.map((s) => {
            const a = AMMO_TYPES.find((x) => x.id === s.ammo);
            if (!a) return null;
            return (
              <img
                key={s.id}
                src={a.src}
                alt=""
                width={a.size}
                height={a.size}
                draggable={false}
                style={{
                  position: "absolute", zIndex: 99999, pointerEvents: "none", mixBlendMode: "multiply",
                  left: (s.go ? s.ex : s.sx) - a.size / 2,
                  top: (s.go ? s.ey : s.sy) - a.size / 2,
                  // The pictures point up, so +90 turns "up" toward the direction of flight
                  transform: `rotate(${s.angle + 90}deg)`,
                  transition: s.go ? `left ${s.ms}ms ease-in, top ${s.ms}ms ease-in` : "none",
                }}
              />
            );
          })}
          {/* a dragged token's distance (only the one who drags sees it) */}
          {moveSvg && (
            <svg
              width={map.w} height={map.h}
              style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", zIndex: 99996, overflow: "visible" }}
            >
              {moveSvg}
            </svg>
          )}
          {/* rulers (only you see them) */}
          {rulerSvg && (
            <svg
              width={map.w} height={map.h}
              style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", zIndex: 99997, overflow: "visible" }}
            >
              {rulerSvg}
            </svg>
          )}
          {/* the square / circle / triangle being dragged */}
          {isGm && polyMode && shapeDraft && (
            <svg
              width={map.w} height={map.h}
              style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none", zIndex: 99996 }}
            >
              <polygon
                points={shapePoints(polyShape, shapeDraft.ax, shapeDraft.ay, shapeDraft.bx, shapeDraft.by, shapeDraft.free, lineW()).map((q) => `${q[0]},${q[1]}`).join(" ")}
                fill={polyNoFill ? "none" : polyFill} fillOpacity={polyOpacity / 100}
                stroke={polyNoStroke ? "#7f8c8d" : polyStroke} strokeDasharray={polyNoStroke ? "6 4" : undefined}
                strokeLinejoin="round" style={{ strokeWidth: sc(3) }}
              />
              <line
                x1={shapeDraft.ax} y1={shapeDraft.ay} x2={shapeDraft.bx} y2={shapeDraft.by}
                stroke="#222" strokeDasharray="4 4" style={{ strokeWidth: sc(1.5) }}
              />
              {dot(shapeDraft.ax, shapeDraft.ay, "#d4380d")}
              <text x={shapeDraft.bx} y={shapeDraft.by} dy="-0.8em" textAnchor="middle" style={labelStyle}>
                {(() => {
                  const ft = Math.round(Math.hypot(shapeDraft.bx - shapeDraft.ax, shapeDraft.by - shapeDraft.ay) * ftPerPx);
                  if (polyShape === "line") return `${ft} ft line, ${lineFt} ft wide`;
                  return polyShape === "circle" ? `${ft} ft radius` : polyShape === "square" ? `${ft} ft cube` : `${ft} ft cone`;
                })()}
              </text>
            </svg>
          )}
          {/* the polygon being drawn */}
          {isGm && polyMode && polyPoints.length > 0 && (
            <svg
              width={map.w} height={map.h}
              style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none", zIndex: 99996 }}
            >
              {polyPoints.length >= 3 && (
                <polygon
                  points={polyPoints.map((q) => `${q[0]},${q[1]}`).join(" ")}
                  fill={polyNoFill ? "none" : polyFill} fillOpacity={polyOpacity / 100} stroke="none"
                />
              )}
              <polyline
                points={polyPoints.map((q) => `${q[0]},${q[1]}`).join(" ")} fill="none"
                stroke={polyNoStroke ? "#7f8c8d" : polyStroke} strokeLinejoin="round" strokeLinecap="round"
                style={{ strokeWidth: sc(3) }}
              />
              {polyPoints.length >= 3 && (
                <line
                  x1={polyPoints[polyPoints.length - 1][0]} y1={polyPoints[polyPoints.length - 1][1]}
                  x2={polyPoints[0][0]} y2={polyPoints[0][1]}
                  stroke="#7f8c8d" strokeLinecap="round" style={{ strokeWidth: sc(2) }}
                />
              )}
              {/* the first corner is bigger: tap it to close the shape */}
              <line
                x1={polyPoints[0][0]} y1={polyPoints[0][1]} x2={polyPoints[0][0] + 0.01} y2={polyPoints[0][1]}
                stroke="#fff" strokeLinecap="round" style={{ strokeWidth: sc(20) }}
              />
              {polyPoints.map((q, i) => (
                <g key={i}>{dot(q[0], q[1], i === 0 ? "#27ae60" : "#2c3e50")}</g>
              ))}
            </svg>
          )}
                    {/* the growing ring while you hold for a ping */}
          {charge && (
            <div
              style={{
                position: "absolute", left: charge.x, top: charge.y, zIndex: 99998, pointerEvents: "none",
                width: "calc(64px * var(--inv, 1))", height: "calc(64px * var(--inv, 1))",
                borderRadius: "50%", boxSizing: "border-box", border: "calc(3px * var(--inv, 1)) solid #f1c40f",
                animation: `vttCharge ${(PING_HOLD_MS - PING_CHARGE_AFTER_MS) / 1000}s linear both`,
              }}
            />
          )}

          {/* pings: a ripple for 2 seconds with the name in the middle */}
          {pings.map((pg) => {
            const color = pg.gm ? "#f1c40f" : "#2980b9";
            return (
              <div
                key={pg.id}
                style={{ position: "absolute", left: pg.x, top: pg.y, width: 0, height: 0, zIndex: 99998, pointerEvents: "none" }}
              >
                {[0, 0.3, 0.6].map((delay) => (
                  <div
                    key={delay}
                    style={{
                      position: "absolute", left: 0, top: 0, boxSizing: "border-box", borderRadius: "50%",
                      width: "calc(190px * var(--inv, 1))", height: "calc(190px * var(--inv, 1))",
                      border: `calc(4px * var(--inv, 1)) solid ${color}`, background: `${color}22`,
                      animation: `vttRipple 1.4s ease-out ${delay}s both`,
                    }}
                  />
                ))}
                <div
                  style={{
                    position: "absolute", left: 0, top: 0, whiteSpace: "nowrap", borderRadius: 14,
                    padding: "calc(3px * var(--inv, 1)) calc(10px * var(--inv, 1))", background: color,
                    color: pg.gm ? "#222" : "#fff", fontSize: "calc(14px * var(--inv, 1))", fontWeight: 700,
                    boxShadow: "0 1px 4px #0006", animation: "vttPingLabel 2s ease-out both",
                  }}
                >
                  {pg.name}
                </div>
              </div>
            );
          })}  
        </div>
        {/* 3D dice are drawn over the visible area, not the whole map; clicks pass through */}
        {createPortal(<div id="dice-layer" style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 200 }} />, document.body)}    
      </div>
      <WeatherLayer weather={weather.state} reduce={weather.reduce} />
      {/* ---------- ruler buttons and dice button ---------- */}
      <div style={{ position: "absolute", top: 62, left: 12, zIndex: 95, display: "flex", flexDirection: "column", gap: 8 }}>
        {(() => {
          // One Ruler button: it turns the last used ruler on or off; the bar it opens switches between the three
          const on = tool !== "none";
          const cur = RULER_BUTTONS.find((b) => b.id === (on ? tool : lastRuler)) ?? RULER_BUTTONS[0];
          return (
            <button
              title="Ruler (line, circle, ranges)"
              aria-label="Ruler" aria-pressed={on}
              onClick={() => {
                setMenuOpen(false);
                setPolyMode(false);
                setPolyPoints([]);
                setTool((t) => (t === "none" ? lastRuler : "none"));
              }}
              style={{
                ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center",
                border: on ? "3px solid #f1c40f" : "1px solid #bbb", background: on ? "#fff6cc" : "#fff",
              }}
            >
              <img
                src={cur.src} alt="" width={22} height={22} draggable={false}
                style={{ mixBlendMode: "multiply", pointerEvents: "none" }}
              />
            </button>
          );
        })()}
        <button
          title="Dice"
          aria-label="Dice"
          onClick={() => {
            setMenuOpen(false);
            setDiceOpen((v) => !v);
          }}
          style={{
            ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center",
            border: diceOpen ? "3px solid #f1c40f" : "1px solid #bbb", background: diceOpen ? "#fff6cc" : "#fff",
          }}
        >
          <img
            src="/assets/dice.webp" alt="" width={22} height={22} draggable={false}
            style={{ mixBlendMode: "multiply", pointerEvents: "none" }}
          />
        </button>
        {isGm && (
          <button
            title="Draw a polygon"
            aria-label="Draw a polygon"
            onClick={() => {
              setMenuOpen(false);
              setTool("none");
              setRuler(null);
              setSelectedDrawing(null);
              setPolyPoints([]);
              setPolyMode((v) => !v);
            }}
            style={{
              ...floating, width: 40, height: 40, borderRadius: "50%", padding: 0, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              border: polyMode ? "3px solid #f1c40f" : "1px solid #bbb", background: polyMode ? "#fff6cc" : "#fff",
            }}
          >
            <img
              src="/assets/polygon.svg" alt="" width={22} height={22} draggable={false}
              style={{ mixBlendMode: "multiply", pointerEvents: "none" }}
            />
          </button>
        )}
      
      {isGm && <MapNotesButton api={notes} floating={floating} draft={noteDraft} setDraft={setNoteDraft} />}
      {isGm && <FxButton api={fx} floating={floating} />}
      {isGm && <GroupRollButton floating={floating} />}
      <WeatherButton api={weather} isGm={isGm} floating={floating} />
      {/* ---------- a drawing is selected (GM) ---------- */}
      {isGm && !polyMode && selectedDrawing && drawings.some((d) => d.id === selectedDrawing) && (
        <div
          style={{
            ...floating, position: "absolute", top: 12, left: 62, zIndex: 100, padding: "8px 10px", fontSize: 13,
            display: "flex", gap: 8, alignItems: "center", flexWrap: "nowrap",
          }}
        >
          <span style={{ whiteSpace: "nowrap" }}>Drawing selected</span>
          {(() => {
            const d = drawings.find((x) => x.id === selectedDrawing) as (Drawing & { fx?: string | null; fxMode?: string | null }) | undefined;
            if (!d) return null;
            const cur = d.fx ?? "";
            const mode = d.fxMode === "lasting" ? "lasting" : "burst";
            return (
              <>
                <select value={cur} title="Spell effect" onChange={(e) => fx.setDrawingFx(d.id, e.target.value || null, mode)}>
                  <option value="">No effect</option>
                  {FX_GROUPS.map((gr) => <optgroup key={gr} label={gr}>{AREA_FX.filter((f) => f.group === gr).map((f) => <option key={f.id} value={f.id}>{f.icon} {f.label}</option>)}</optgroup>)}
                </select>
                {cur && (
                  <select value={mode} title="Burst: plays once. Lasting: keeps playing." onChange={(e) => fx.setDrawingFx(d.id, cur, e.target.value)}>
                    <option value="burst">Burst</option>
                    <option value="lasting">Lasting</option>
                  </select>
                )}
                {cur && <button onClick={() => fx.play(d.id)} title="Play the effect again for everybody">▶ Play</button>}
              </>
            );
          })()}
          <button
            onClick={() => {
              socket.emit("drawingDelete", { id: selectedDrawing });
              setSelectedDrawing(null);
            }}
            style={{ color: "#c0392b", lineHeight: 0 }} title="Delete drawing (Delete / Backspace key)" aria-label="Delete drawing"
          >
            <TrashIcon title="Delete drawing (Delete / Backspace key)" />
          </button>
          <button onClick={() => setSelectedDrawing(null)}>Close</button>
        </div>
      )}
      </div>
      
      {/* ---------- ruler tool bar: on while a tool is on or a drawing is on the map ---------- */}
      
      {/* ---------- ruler tool bar: on while a tool is on or a drawing is on the map ---------- */}
      {(tool !== "none" || ruler) && (
        <div
          style={{
            ...floating, position: "absolute", top: 12, left: 62, zIndex: 100, padding: "8px 10px", fontSize: 13,
            maxWidth: `calc(100% - ${open && !narrow ? PANEL_W + 100 : 74}px)`,
            display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap",
          }}
        >
          <span style={{ display: "inline-flex", gap: 4 }}>
            {RULER_BUTTONS.map((b) => (
              <button
                key={b.id} title={b.label} aria-label={b.label} aria-pressed={tool === b.id}
                onClick={() => {
                  setLastRuler(b.id);
                  setPolyMode(false);
                  setPolyPoints([]);
                  setTool(b.id);
                }}
                style={{
                  width: 32, height: 32, padding: 0, borderRadius: 8, cursor: "pointer",
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  border: tool === b.id ? "2px solid #f1c40f" : "1px solid #bbb", background: tool === b.id ? "#fff6cc" : "#fff",
                }}
              >
                <img src={b.src} alt="" width={20} height={20} draggable={false} style={{ mixBlendMode: "multiply", pointerEvents: "none" }} />
              </button>
            ))}
          </span>
          <span>{tool !== "none" ? TOOL_HELP[tool] : "A measurement is on the map."}</span>
          <button onClick={() => setTool("none")} disabled={tool === "none"}>Stop</button>
          <button onClick={() => setRuler(null)} disabled={!ruler}>Clear</button>
        </div>
      )}

      {/* ---------- the dice pad (opens from the dice button) ---------- */}
      {diceOpen && (
        <div
          style={{
            ...floating, position: "absolute", top: 206, left: 62, zIndex: 96, padding: 10,
            width: "min(340px, calc(100% - 74px))", maxHeight: "calc(100% - 218px)", overflowY: "auto",
          }}
        >
          <div style={{ ...row, justifyContent: "space-between", marginBottom: 6 }}>
            <b>Dice</b>
            <button onClick={() => setDiceOpen(false)} aria-label="Close the dice pad">✕</button>
          </div>
          <ChatPanel
            mode="dice" me={me} members={members} messages={messages} dice3d={dice3d} onDice3d={setDice3d}
            onRoll={() => {
              // On phones, clear the screen so the dice can be seen
              if (narrow) {
                setDiceOpen(false);
                setOpen(false);
                setMenuOpen(false);
              }
            }}
          />
        </div>
      )}

      {/* ---------- polygon drawing bar (GM) ---------- */}
      {isGm && polyMode && (
        <div
          style={{
            ...floating, position: "absolute", top: 12, left: 62, zIndex: 100, padding: "8px 10px", fontSize: 13,
            maxWidth: `calc(100% - ${open && !narrow ? PANEL_W + 100 : 74}px)`,
            display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
          }}
        >
          <span style={{ display: "inline-flex", gap: 4 }}>
            {SHAPES.map((s) => (
              <button
                key={s.id} title={s.label} aria-label={s.label} aria-pressed={polyShape === s.id}
                onClick={() => { setPolyShape(s.id); setPolyPoints([]); }}
                style={{
                  width: 32, height: 28, padding: 0, cursor: "pointer", borderRadius: 4, display: "inline-flex", alignItems: "center", justifyContent: "center",
                  border: polyShape === s.id ? "2px solid #f1c40f" : "1px solid var(--vtt-border, #bbb)",
                  background: polyShape === s.id ? "#f1c40f33" : "transparent", color: "inherit",
                }}
              >
                <svg viewBox="0 0 24 24" width={18} height={18} aria-hidden><path d={s.icon} fill="currentColor" /></svg>
              </button>
            ))}
          </span>
          {polyShape === "line" && (
            <label style={{ display: "flex", alignItems: "center", gap: 4 }} title="How wide the line is (D&D: most line spells are 5 ft wide)">
              Width
              <input
                type="number" min={1} max={200} step={measure.ftPerSquare > 0 ? measure.ftPerSquare : 5} value={lineFt} style={{ width: 56 }} aria-label="Line width in feet"
                onChange={(e) => { const v = Math.round(Number(e.target.value)); if (Number.isFinite(v)) setLineFt(Math.max(1, Math.min(200, v))); }}
              />
              ft
            </label>
          )}
          <label style={{ display: "flex", alignItems: "center", gap: 4 }} title="Spell effect: moving particles inside the shape">
            Effect
            <select value={polyFx} onChange={(e) => setPolyFx(e.target.value)}>
              <option value="">None</option>
              {FX_GROUPS.map((gr) => <optgroup key={gr} label={gr}>{AREA_FX.filter((f) => f.group === gr).map((f) => <option key={f.id} value={f.id}>{f.icon} {f.label}</option>)}</optgroup>)}
            </select>
            {polyFx && (
              <select value={polyFxMode} onChange={(e) => setPolyFxMode(e.target.value)} title={FX_MODES.find((m) => m.id === polyFxMode)?.hint}>
                {FX_MODES.map((m) => <option key={m.id} value={m.id} title={m.hint}>{m.label}</option>)}
              </select>
            )}
          </label>
          <span>
            {polyShape === "polygon"
              ? "Tap the map to add corners. Tap the first corner to close. Drag to pan."
              : polyShape === "line"
              ? "Press where the line starts and drag: the drag sets its direction and length. The size is shown in feet."
              : "Press where it starts and drag: it grows toward the drag. The size is shown in feet."}
          </span>
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            Border
            <input type="color" value={polyStroke} disabled={polyNoStroke} onChange={(e) => setPolyStroke(e.target.value)} />
            <input
              type="checkbox" checked={polyNoStroke} disabled={polyNoFill}
              onChange={(e) => setPolyNoStroke(e.target.checked)}
            />
            transparent
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            Fill
            <input type="color" value={polyFill} disabled={polyNoFill} onChange={(e) => setPolyFill(e.target.value)} />
            <input
              type="range" min={polyNoStroke ? 5 : 0} max={100} step={5} value={polyOpacity} style={{ width: 90 }}
              title="Fill opacity (0% = no fill)" aria-label="Fill opacity"
              onChange={(e) => {
                const v = Number(e.target.value);
                setPolyOpacity(v);
                setPolyNoFill(v === 0);
              }}
            />
            <span style={{ minWidth: 34, textAlign: "right" }}>{polyOpacity}%</span>
          </label>
          <button disabled={polyPoints.length < 3} onClick={finishPolygon}>Finish</button>
          <button disabled={polyPoints.length === 0} onClick={() => setPolyPoints((pts) => pts.slice(0, -1))}>
            Undo point
          </button>
          <button disabled={polyPoints.length === 0} onClick={() => setPolyPoints([])}>Cancel shape</button>
          <button
            onClick={() => {
              setPolyMode(false);
              setPolyPoints([]);
            }}
          >
            Done
          </button>
        </div>
      )}

      
      {/* ---------- menu button and menu ---------- */}
      <button
        onClick={() => setMenuOpen((v) => !v)}
        title="Menu"
        style={{
          position: "absolute", top: 12, left: 12, zIndex: 100, width: 40, height: 40, borderRadius: 20,
          border: "1px solid #888", background: "#fffe", fontSize: 18, cursor: "pointer",
        }}
      >
        ☰
        {unread > 0 && (
          <span
            style={{
              position: "absolute", top: -4, right: -4, background: "#e74c3c", color: "#fff", borderRadius: 10,
              fontSize: 11, minWidth: 18, height: 18, lineHeight: "18px", textAlign: "center",
            }}
          >
            {unread}
          </span>
        )}
      </button>

      {menuOpen && (
        <div style={{ ...floating, position: "absolute", top: 60, left: 12, zIndex: 100, width: 270, padding: 12 }}>
          <div>
            <b>{init.campaign.name}</b>
          </div>
          <div style={{ fontSize: 12, color: "var(--vtt-subtext, #555)", marginTop: 2 }}>
            {me.name} ({isGm ? "GM" : "player"}){" "}
            {isGm && <button onClick={leaveRoom} title="Back to all your game rooms">My rooms</button>}{" "}
            <button onClick={signOut}>Sign out</button>
          </div>
          <div style={{ ...row, marginTop: 10 }}>
            <button onClick={() => zoomBy(1 / 1.25)} title="Zoom out">−</button>
            <span
              ref={(el) => {
                zoomRef.current = el;
                if (el) el.textContent = `${Math.round(view.current.z * 100)}%`;
              }}
              style={{ minWidth: 44, textAlign: "center", fontSize: 13 }}
            />
            <button onClick={() => zoomBy(1.25)} title="Zoom in">+</button>
            <button onClick={resetZoom}>100%</button>
          </div>
          <div style={{ ...row, marginTop: 6 }}>
            <button onClick={fitMap}>Fit map</button>
            {ownTokens.length > 0 && (
              <button onClick={cycleOwnToken} title="Go to my token (press again for the next one)">
                My token
                {ownTokens.length > 1
                  ? lastOwn >= 0
                    ? ` ${Math.min(lastOwn, ownTokens.length - 1) + 1}/${ownTokens.length}`
                    : ` (${ownTokens.length})`
                  : ""}
              </button>
            )}
          </div>
          <label style={{ display: "block", fontSize: 13, marginTop: 8 }}>
            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to grid
          </label>
          <label style={{ display: "block", fontSize: 13 }}>
            <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} /> Show grid
          </label>
          <label style={{ display: "block", fontSize: 13 }}>
            <input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} /> Show all names
        </label>
          <div style={{ marginTop: 10, fontWeight: 600, fontSize: 13 }}>Measure</div>
          <div style={{ ...row, marginTop: 4 }}>
            <button onClick={() => setRuler(null)} disabled={!ruler}>Clear</button>
          </div>
          {isGm && (
            <div style={{ marginTop: 8 }}>
              <button onClick={() => { setMenuOpen(false); setPwOpen(true); }}>Change password</button>
            </div>
          )}
        </div>
      )}
      {/* ---------- players: roll initiative ---------- */}
      {showInitPopup && (
        <div
          style={{
            ...floating, position: "absolute", left: "50%", transform: "translateX(-50%)", zIndex: 135,
            bottom: narrow && open ? "calc(58% + 12px)" : 16, width: "min(340px, calc(100% - 24px))",
            padding: 14, border: "2px solid #f1c40f",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 17 }}>Roll initiative!</div>
          <div style={{ fontSize: 12, color: "var(--vtt-subtext, #555)", marginTop: 2 }}>
            The GM started initiative. Roll a d{initiative.die} for your token{myPending.length > 1 ? "s" : ""}.
          </div>
          {myPending.map((e) => {
            const t = tokens[e.tokenId];
            if (!t) return null;
            return (
              <div key={e.tokenId} style={{ ...row, flexWrap: "nowrap", marginTop: 8 }}>
                <span
                  style={{
                    width: 26, height: 26, flex: "none", border: "1px solid #bbb",
                    borderRadius: t.image ? 4 : "50%",
                    background: t.image ? `url(${t.image}) center / contain no-repeat` : "#9e9e9e",
                  }}
                />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {t.label}
                </span>
                <button
                  onClick={() => {
                    socket.emit("initiativeRoll", { tokenId: e.tokenId });
                    if (narrow) {
                      // On phones, clear the screen so the dice can be seen
                      setOpen(false);
                      setMenuOpen(false);
                    }
                  }}
                >
                  Roll d{initiative.die}
                </button>
              </div>
            );
          })}
          <div style={{ marginTop: 10, textAlign: "right" }}>
            <button onClick={() => setInitDismissed(initiative.startedAt)}>Later</button>
          </div>
        </div>
      )}
            {/* ---------- turn bar: round, whose turn it is and who is next ---------- */}
      {initiative.active && initiative.current && (
        <div
          style={{
            ...floating, position: "absolute", top: 12, zIndex: 98, padding: "6px 14px", fontSize: 13,
            left: `calc((100% - ${open && !narrow ? PANEL_W + 12 : 0}px) / 2)`, transform: "translateX(-50%)",
            maxWidth: `calc(100% - ${open && !narrow ? PANEL_W + 12 : 0}px - 150px)`,
            display: "flex", gap: 12, alignItems: "center", justifyContent: "center", flexWrap: "wrap",
            background: myTurn ? "#fff3b0" : "#fff", border: myTurn ? "2px solid #f1c40f" : "1px solid #bbb",
          }}
        >
          <b>Round {initiative.round}</b>
          <span>
            {myTurn ? "Your turn: " : "Now: "}
            <b>{turnName(initiative.current)}</b>
          </span>
          <span style={{ color: "var(--vtt-subtext, #555)" }}>Next: {turnName(initiative.next)}</span>
        </div>
      )}
      {/* the character sheet window: here, outside the side panel, so it works with the panel minimized */}
  <SheetWindowHost api={sheets} isGm={isGm} members={members} tokenOf={tokenOfSheet} onFind={findSheetToken} />
  {/* ---------- dice result popup (drawn above everything, see RollPopup.tsx) ---------- */}
  <RollPopup popup={rollPopup} narrow={narrow} onClose={() => setRollPopup(null)} />
      
            {/* ---------- action popups: ammo (Ranged Attack only), then target ---------- */}
      {picker && pickerSource && pickerAction && (
        <div
          onClick={closePicker}
          style={{
            position: "absolute", inset: 0, zIndex: 150, background: "#0004",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ ...floating, width: 320, maxWidth: "100%", maxHeight: "70%", display: "flex", flexDirection: "column" }}
          >
            <div style={{ ...row, padding: "10px 12px", borderBottom: "1px solid var(--vtt-border, #ddd)" }}>
              <img src={pickerAction.src} alt="" width={22} height={22} style={{ mixBlendMode: "multiply" }} />
              <b style={{ flex: 1 }}>{pickerAction.label}</b>
              <button onClick={closePicker} aria-label="Close">✕</button>
            </div>

            {needAmmo ? (
              <>
                <div style={{ padding: "8px 12px 0", fontSize: 12, color: "var(--vtt-subtext, #777)" }}>
                  {pickerSource.label}: choose the ammo
                </div>
                <div style={{ padding: 8 }}>
                  {AMMO_TYPES.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => chooseAmmo(a.id)}
                      style={{
                        display: "flex", width: "100%", alignItems: "center", gap: 10, textAlign: "left",
                        padding: "8px 10px", marginBottom: 4, cursor: "pointer",
                        border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8, background: "transparent", color: "inherit",
                      }}
                    >
                      <img src={a.src} alt="" width={28} height={28} style={{ mixBlendMode: "multiply" }} />
                      <span style={{ flex: 1 }}>{a.label}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div style={{ padding: "8px 12px 0", fontSize: 12, color: "var(--vtt-subtext, #777)" }}>
                  {pickerSource.label}: choose a target{pickerAmmo ? ` (${pickerAmmo.label})` : ""}
                </div>
                <div style={{ overflowY: "auto", padding: 8 }}>
                  {targets.length === 0 && <div style={{ color: "var(--vtt-subtext, #777)", padding: 8 }}>There are no other tokens.</div>}
                  {targets.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => chooseTarget(t)}
                      style={{
                        display: "flex", width: "100%", alignItems: "center", gap: 8, textAlign: "left",
                        padding: "8px 10px", marginBottom: 4, cursor: "pointer",
                        border: "1px solid var(--vtt-border, #ddd)", borderRadius: 8, background: "transparent", color: "inherit",
                      }}
                    >
                      <span
                        style={{
                          width: 16, height: 16, borderRadius: "50%", flex: "none",
                          background: t.image ? `url(${t.image}) center / contain` : t.color,
                        }}
                      />
                      <span style={{ flex: 1 }}>
                        {t.label}
                        {t.hidden ? " (hidden)" : ""}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--vtt-subtext, #777)" }}>{ownerName(t.ownerId)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {/* ---------- token action buttons: shown while one of your tokens is selected ---------- */}
      {actionToken && isGm && sheets.engine !== "dnd5e" && ( /* D&D 5e: no action buttons (sheets do the rolls) */
        <div
          style={{
            position: "absolute", left: 0, right: open && !narrow ? PANEL_W + 12 : 0,
            bottom: narrow && open ? "calc(58% + 12px)" : 16, zIndex: 80,
            display: "flex", justifyContent: "center", gap: narrow ? 8 : 10, pointerEvents: "none",
          }}
        >
          {TOKEN_ACTIONS.map((a) => {
            const on = action !== null && action.tokenId === actionToken.id && action.id === a.id;
            const d = narrow ? 56 : 72;
            return (
              <button
                key={a.id}
                title={`${a.label} (${actionToken.label})`}
                aria-label={a.label}
                onClick={() => onTokenAction(a.id)}
                style={{
                  ...floating, pointerEvents: "auto", width: d, height: d, borderRadius: "50%", padding: 0,
                  cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                  border: on ? "3px solid #f1c40f" : "1px solid #bbb", background: on ? "#fff6cc" : "#fff",
                }}
              >
                <img
                  src={a.src} alt="" width={d * 0.6} height={d * 0.6} draggable={false}
                  style={{ mixBlendMode: "multiply", pointerEvents: "none" }}
                />
              </button>
            );
          })}
        </div>
      )}

      {/* ---------- tab dock (panel minimized): a column on the right; on phones one menu button that fans out ---------- */}
      {!open && (
        narrow ? (
          <div
            style={{
              position: "absolute", right: 12, bottom: 12, zIndex: 90, display: "flex", flexDirection: "column-reverse",
              alignItems: "flex-end", gap: 6,
            }}
          >
            <button
              onClick={() => setDockOpen((v) => !v)} title="Menu" aria-label="Menu" aria-expanded={dockOpen}
              style={{
                ...floating, position: "relative", width: 48, height: 48, borderRadius: "50%", padding: 0,
                cursor: "pointer", fontSize: 22,
              }}
            >
              {dockOpen ? "\u2715" : "\u2630"}
              {!dockOpen && unread ? (
                <span
                  style={{
                    position: "absolute", top: 0, right: 0, background: "#e74c3c", color: "#fff", borderRadius: 9,
                    fontSize: 10, minWidth: 16, height: 16, lineHeight: "16px", textAlign: "center",
                  }}
                >
                  {unread}
                </span>
              ) : null}
            </button>
            {dockOpen &&
              [...tabs].reverse().map((t) => (
                <IconTab
                  key={t} id={t} variant="dock" size={24}
                  badge={t === "chat" ? unread : 0}
                  onClick={() => {
                    setDockOpen(false);
                    openTab(t);
                  }}
                />
              ))}
          </div>
        ) : (
          <div
            style={{
              position: "absolute", right: 12, bottom: 12, zIndex: 90, display: "flex", flexDirection: "column",
              flexWrap: "wrap", alignContent: "flex-end", gap: 6, maxHeight: "calc(100% - 24px)",
            }}
          >
            {tabs.map((t) => (
              <IconTab
                key={t} id={t} variant="dock" size={24}
                badge={t === "chat" ? unread : 0} onClick={() => openTab(t)}
              />
            ))}
          </div>
        )
      )}

      {/* ---------- first-time hint for players ---------- */}
      {hint && !open && !actionToken && (
        <div
          style={{
            position: "absolute", left: "50%", bottom: 16, transform: "translateX(-50%)", zIndex: 90,
            background: "#222d", color: "#fff", borderRadius: 16, padding: "8px 14px", fontSize: 13,
            maxWidth: "calc(100% - 32px)", textAlign: "center", pointerEvents: "none",
          }}
        >
          {mine ? "Double-tap your token to open chat, dice and your stats" : "Tap ☰ to open chat and dice. Your GM will give you a token."}
        </div>
      )}

      {/* ---------- new message pop-up ---------- */}
      {toast && !(open && tab === "chat") && (
        <div
          onClick={() => openTab("chat")}
          style={{
            ...floating, position: "absolute", left: 12, zIndex: 110, maxWidth: "min(360px, calc(100% - 24px))",
            bottom: narrow && open ? "calc(58% + 12px)" : 12, padding: "8px 12px", fontSize: 13, cursor: "pointer",
            background: "#f3ecff",
          }}
        >
          {toastText(toast)}
        </div>
      )}

      {/* ---------- tabbed panel ---------- */}
      {open && (
        <div
          style={{
            position: "absolute", zIndex: 90, display: "flex", flexDirection: "column",
            background: "var(--vtt-bg, #fff)", border: "1px solid var(--vtt-border, #bbb)", color: "var(--vtt-text, #222)", boxShadow: "0 6px 24px #0005",
            borderRadius: 10, ...panelPos,
          }}
        >
                    <div style={{ display: "flex", alignItems: "stretch", gap: 2, padding: "8px 8px 0", borderBottom: "1px solid var(--vtt-border, #ddd)" }}>
            {tabs.map((t) => (
              <IconTab
                key={t} id={t} variant="tab" size={22} stretch active={tab === t}
                badge={t === "chat" ? unread : 0} onClick={() => openTab(t)}
              />
            ))}
            <button
              onClick={() => setOpen(false)}
              title="Minimize"
              style={{ flex: "none", width: 36, border: "none", background: "transparent", color: "var(--vtt-text, #222)", cursor: "pointer", fontSize: 16 }}
            >
              –
            </button>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
            <div style={show("chat")}>
                          <ChatPanel
                mode="chat" large={!narrow} me={me} members={members} messages={messages}
                dice3d={dice3d} onDice3d={setDice3d} onClear={isGm ? clearChat : undefined}
              />    
            </div>
            

            {/* Initiative tracker */}
            <div style={show("initiative")}>
              <div style={{ ...row, justifyContent: "space-between" }}>
                <b>Initiative{initiative.active ? ` (d${initiative.die})` : ""}</b>
                <span style={{ fontSize: 13, fontWeight: 600, color: initiative.active ? "#1a7f37" : "#777" }}>
                  {initiative.active ? `Round ${initiative.round}` : "Not started"}
                </span>
              </div>

              {initiative.active && (
                <div style={{ marginTop: 6, fontSize: 13 }}>
                  <div>
                    Now: <b>{initiative.current ? turnName(initiative.current) : "turns not started"}</b>
                  </div>
                  <div style={{ color: "var(--vtt-subtext, #555)" }}>Next: {turnName(initiative.next)}</div>
                </div>
              )}

              {isGm && (
                <>
                  <div style={{ ...row, marginTop: 8 }}>
                    <button onClick={startInitiative}>
                      {initiative.active ? "Restart initiative" : "Start initiative"}
                    </button>
                    <button onClick={endInitiative} disabled={!initiative.active}>End initiative</button>
                    {initiative.active && (() => {
                      // GM tokens (NPCs / monsters) in the list that have no value yet
                      const todo = initiative.entries.filter((e) => e.value === null && tokens[e.tokenId]?.ownerId === null).length;
                      return (
                        <button
                          onClick={() => socket.emit("initiativeRollGm")} disabled={todo === 0}
                          title="Roll initiative for every GM token (NPC / monster) that has no value yet. Players roll their own."
                        >
                          Roll for GM tokens{todo ? ` (${todo})` : ""}
                        </button>
                      );
                    })()}
                  </div>
                  {initiative.active && (
                    <div style={{ ...row, marginTop: 8 }}>
                      <button onClick={() => socket.emit("initiativePrev")} disabled={!initiative.current}>
                        ◀ Previous turn
                      </button>
                      <button onClick={() => socket.emit("initiativeNext")} disabled={initiative.order.length === 0}>
                        {initiative.current ? "Next turn ▶" : "Start turns ▶"}
                      </button>
                    </div>
                  )}
                </>
              )}

              {!initiative.active && (
                <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)", marginTop: 8 }}>
                  {isGm
                    ? "Start initiative to list every token on this map and ask the players to roll. Choose the dice in Settings."
                    : "The GM has not started initiative."}
                </div>
              )}

              {initiative.active && initRows.length === 0 && (
                <div style={{ fontSize: 13, color: "var(--vtt-subtext, #777)", marginTop: 8 }}>No tokens in the list.</div>
              )}

              {initiative.active &&
                initRows.map((e) => {
                  const t = tokens[e.tokenId];
                  const mineRow = t.ownerId === me.id;
                  const isNow = e.tokenId === initiative.current;
                  const isNext = e.tokenId === initiative.next && !isNow;
                  return (
                    <div
                      key={e.tokenId}
                      style={{
                        ...row, flexWrap: "nowrap", borderTop: "1px solid var(--vtt-border, #eee)", marginTop: 6, paddingTop: 6,
                        background: isNow ? "#fff3b0" : isNext ? "#e8f3ff" : mineRow ? "#fff9e0" : undefined,
                      }}
                    >
                      <span
                        style={{
                          width: 26, height: 26, flex: "none", border: "1px solid #bbb",
                          borderRadius: t.image ? 4 : "50%",
                          background: t.image ? `url(${t.image}) center / contain no-repeat` : "#9e9e9e",
                        }}
                      />
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {t.label}
                        {t.hidden ? " (hidden)" : ""}
                      </span>
                      {isNow && <b style={{ fontSize: 11, color: "#8a6d00" }}>NOW</b>}
                      {isNext && <b style={{ fontSize: 11, color: "#1f6fb2" }}>NEXT</b>}
                      {isGm ? (
                        <>
                          <button
                            onClick={() => socket.emit("initiativeTurn", { tokenId: e.tokenId })}
                            disabled={e.value === null}
                            title="Make it this token's turn"
                          >
                            ▶
                          </button>
                          <input
                            key={`${e.tokenId}iv${e.value}`} type="number" placeholder="-"
                            defaultValue={e.value ?? ""} style={{ width: 56 }}
                            onBlur={(ev) => setInitValue(e.tokenId, ev.target.value, e.value)}
                          />
                          <button
                            onClick={() => socket.emit("initiativeRoll", { tokenId: e.tokenId })}
                            title={`Roll a d${initiative.die}`}
                          >
                            Roll
                          </button>
                          <button
                            onClick={() => socket.emit("initiativeRemove", { tokenId: e.tokenId })}
                            title="Remove from initiative"
                          >
                            ✕
                          </button>
                        </>
                      ) : e.value !== null ? (
                        <b style={{ minWidth: 32, textAlign: "right" }}>{e.value}</b>
                      ) : mineRow ? (
                        <button onClick={() => socket.emit("initiativeRoll", { tokenId: e.tokenId })}>
                          Roll d{initiative.die}
                        </button>
                      ) : (
                        <span style={{ color: "var(--vtt-subtext, #999)" }}>-</span>
                      )}
                    </div>
                  );
                })}

              {isGm && initiative.active && notInList.length > 0 && (
                <div style={{ ...row, marginTop: 14 }}>
                  <select value={initAddId} onChange={(e) => setInitAddId(e.target.value)}>
                    <option value="">Add a token...</option>
                    {notInList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                        {t.hidden ? " (hidden)" : ""}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={!initAddId}
                    onClick={() => {
                      socket.emit("initiativeAdd", { tokenId: initAddId });
                      setInitAddId("");
                    }}
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            {/* Character sheets */}
            <div style={show("sheets")}>
              <SheetsPanel api={sheets} isGm={isGm} members={members} tokenOf={tokenOfSheet} onFind={findSheetToken} />
            </div>

            {/* Settings */}
            <div style={show("settings")}>
              {isGm ? (
                <div>
                  <EngineSettings api={sheets} isGm />
                  <ThemeSettings api={theme} />
                  <div style={{ fontWeight: 600, marginTop: 20 }}>Initiative dice</div>
                  <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)", marginTop: 2 }}>
                    The dice rolled for initiative, by the players and by the GM.
                  </div>
                  <div style={{ ...row, marginTop: 6, gap: 14 }}>
                    {[6, 10, 20].map((d) => (
                      <label key={d} style={{ fontSize: 14 }}>
                        <input
                          type="radio" name="initiative-die" checked={initiative.die === d}
                          onChange={() => socket.emit("setInitiativeDie", d)}
                        />{" "}
                        D{d}
                      </label>
                    ))}
                  </div>

                  <div style={{ fontWeight: 600, marginTop: 20 }}>Measurement</div>
                  <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)", marginTop: 2 }}>
                    Used by the rulers (Line, Circle, Ranges). Each range is the outer limit in feet, measured from
                    the edge of the token. They must grow from Melee to Far.
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "auto 80px", gap: "6px 10px", marginTop: 8, alignItems: "center" }}>
                    {(
                      [
                        ["ftPerSquare", "Feet per square"],
                        ["melee", "Melee (ft)"],
                        ["veryClose", "Very close (ft)"],
                        ["close", "Close (ft)"],
                        ["far", "Far (ft)"],
                      ] as const
                    ).map(([k, label]) => (
                      <label key={k} style={{ display: "contents", fontSize: 14 }}>
                        <span>{label}</span>
                        <input
                          type="number" min={1} value={mVal(k)}
                          onChange={(e) => setMeasureDraft((d) => ({ ...d, [k]: e.target.value }))}
                        />
                      </label>
                    ))}
                  </div>
                  <div style={{ ...row, marginTop: 10 }}>
                    <button onClick={saveMeasure}>Save</button>
                    {measureNote && (
                      <span style={{ fontSize: 13, color: measureNote === "Saved" ? "#1a7f37" : "#c0392b" }}>
                        {measureNote}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <EngineSettings api={sheets} isGm={false} />
              )}
            </div>

            {/* Player: own token(s) */}
            {!isGm && (
              <div style={show("token")}>
                {ownTokens.length === 0 && <div style={{ color: "var(--vtt-subtext, #777)" }}>You do not have a token yet.</div>}
                {ownTokens.map((t) => (
                  <div key={t.id} id={`tok-${t.id}`} style={cardStyle(t.id)}>
                    <div style={row}>
                      <span
                        style={{
                          width: 44, height: 44, borderRadius: "50%", flex: "none", border: "2px solid var(--vtt-border, #ddd)",
                          background: t.image ? `url(${t.image}) center / contain no-repeat` : "#9e9e9e",
                          transform: t.image ? `rotate(${t.rot ?? 0}deg) scaleX(${t.flip ? -1 : 1})` : undefined,
                        }}
                      />
                      <div style={{ flex: 1 }}>
                        <b>{t.label}</b>
                        <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)" }}>Size {t.size}x{t.size}</div>
                      </div>
                      <FindButton onClick={() => centerOn(t)} />
                    </div>
                    <div style={{ ...row, marginTop: 8 }}>
                      HP
                      <input
                        key={`${t.id}hp${t.hp}`} type="number" defaultValue={t.hp} style={{ width: 60 }}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isNaN(v) && v !== t.hp) setHp(t.id, v);
                        }}
                      />
                      / {t.maxHp}
                    </div>
                    {hpBar(t)}
                    {lookControls(t)}
                  </div>
                ))}
              </div>
            )}

            {/* GM: all tokens and the add form */}
            {isGm && (
              <div style={show("tokens")}>
                <details style={{ marginBottom: 10 }}>
                  <summary style={{ cursor: "pointer", fontWeight: 600 }}>Add token</summary>
                  <div style={{ ...row, marginTop: 8 }}>
                    <input
                      placeholder="Token name"
                      value={newLabel}
                      maxLength={20}
                      onChange={(e) => setNewLabel(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && addToken()}
                      style={{ flex: 1, minWidth: 100 }}
                    />
                  </div>
                  <div style={{ ...row, marginTop: 6 }}>
                    <select value={newSize} onChange={(e) => setNewSize(Number(e.target.value))}>
                      {SIZES.map((s) => (
                        <option key={s} value={s}>{s}x{s}</option>
                      ))}
                    </select>
                    <select value={newOwner} onChange={(e) => setNewOwner(e.target.value)}>
                      <option value="">GM (NPC / monster)</option>
                      {players.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <label>
                      HP{" "}
                      <input
                        type="number" min={1} max={9999} value={newHp} style={{ width: 60 }}
                        onChange={(e) => setNewHp(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div style={{ ...row, marginTop: 6 }}>
                    <label style={{ fontSize: 13 }}>
                      <input type="checkbox" checked={newHidden} onChange={(e) => setNewHidden(e.target.checked)} />{" "}
                      Hidden from players
                    </label>
                    <label style={{ fontSize: 13 }}>
                      <input type="checkbox" checked={newSave} onChange={(e) => setNewSave(e.target.checked)} />{" "}
                      Save to library
                    </label>
                    {hasSheets && (
       <label style={{ fontSize: 13 }} title="Makes a character sheet with the token's name and HP and links the token to it">
         <input type="checkbox" checked={newSheet} onChange={(e) => setNewSheet(e.target.checked)} />{" "}
         Create character sheet
       </label>
     )}
     <button onClick={addToken}>Add</button>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)", marginTop: 6 }}>
                    The token appears in the middle of what you see. Then use "Add image" on its card.
                  </div>
                </details>

                {status}
                <TokensList
                  tokens={Object.values(tokens)} isGm={isGm} meId={me.id} selectedId={selectedId} sheets={sheets} hasSheets={hasSheets} library={library}
                  select={(t) => {
                    setSelectedId(t.id);
                    centerOn(t);
                  }}
                  setHp={(t, hp) => update(t.id, { hp })}
                  setMaxHp={(t, maxHp) => update(t.id, { maxHp })}
                  note={(text) => setUploadError(text)}
                />
              </div>
            )}

 {/* Library contents: the GM adds them, everybody searches them and adds them to a sheet */}
            {hasSheets && (
              <div style={show("library")}>
                <LibraryContents api={sheets} isGm={isGm} collapsible={isGm} />
              </div>
            )}
            {/* GM: library of maps and saved tokens */}
            {isGm && (
              <div style={show("library")}>
                <div style={{ fontWeight: 600 }}>Maps {tier ? `${tier.mapCount} / ${tier.maxMaps}` : ""}</div>
                {tier && (
                  <div style={{ fontSize: 12, color: "var(--vtt-subtext, #777)" }}>
                    {TIER_NAMES[tier.tier]} tier · pictures use {fmtMb(tier.usedBytes)} of {tier.storageMb} MB (all your rooms)
                  </div>
                )}
                {libNote && <div style={{ fontSize: 13, color: "#1a5fb4", marginTop: 4 }}>{libNote}</div>}
                {status}
                <div style={{ ...row, marginTop: 8, flexWrap: "nowrap" }}>
                  <input
                    placeholder="New map name" value={newMapName} maxLength={40} style={{ flex: 1, minWidth: 0 }}
                    onChange={(e) => setNewMapName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !mapsFull && createMap()}
                  />
                  <button onClick={createMap} disabled={mapsFull}>Add map</button>
                </div>
                {tier && mapsFull && (
                  <div style={{ fontSize: 12, color: "#c0392b", marginTop: 4 }}>
                    Map limit reached for the {TIER_NAMES[tier.tier]} tier. Delete a map or ask for a higher tier.
                  </div>
                )}

                {playerMapId && playerMapId !== activeMapId && (
                  <div style={{ fontSize: 12, color: "#1a7f37", marginTop: 6 }}>
                    The players are on "{maps.find((x) => x.id === playerMapId)?.name ?? "another map"}". You are preparing this one;
                    press Activate to bring them here.
                  </div>
                )}
                {maps.map((m) => {
                  const active = m.id === activeMapId; // the GM has it open
                  const live = m.id === playerMapId; // the players are on it
                  const pic = m.thumb ?? m.image;
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: "flex", gap: 8, border: active ? "2px solid #f1c40f" : live ? "2px solid #2ecc71" : "1px solid var(--vtt-border, #ddd)",
                        borderRadius: 8, padding: 8, marginTop: 8,
                      }}
                    >
                      <div
                        onClick={() => openMap(m)}
                        title={active ? "You have this map open" : "Click to open this map (only for you)"}
                        style={{
                          width: 96, height: 72, flex: "none", borderRadius: 6, overflow: "hidden",
                          background: "#e8e0cc", border: "1px solid var(--vtt-border, #ccc)", cursor: active ? "default" : "pointer",
                          display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: "var(--vtt-subtext, #777)",
                        }}
                      >
                        {pic ? (
                          <img
                            src={pic} alt="" loading="lazy" draggable={false}
                            style={{ width: "100%", height: "100%", objectFit: "contain" }}
                          />
                        ) : (
                          "No picture"
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <input
                          key={m.id + m.name}
                          defaultValue={m.name}
                          maxLength={40}
                          style={{ width: "100%", boxSizing: "border-box" }}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v && v !== m.name) socket.emit("renameMap", { id: m.id, name: v });
                          }}
                        />
                        <div style={{ ...row, marginTop: 4 }}>
                          {active ? (
                            <span title="You have this map open" aria-label="You have this map open" style={{ ...mapIconBtn, background: "#fff6cc", border: "2px solid #f1c40f" }}>
                              <MapIcon d={EYE} color="#8a6d00" />
                            </span>
                          ) : (
                            <button onClick={() => openMap(m)} title="Open this map for you only (to prepare it)" aria-label="Open" style={mapIconBtn}>
                              <MapIcon d={EYE} color="#333" />
                            </button>
                          )}
                          {live ? (
                            <span title="The players are on this map" aria-label="The players are on this map" style={{ ...mapIconBtn, background: "#e8f8ee", border: "2px solid #2ecc71" }}>
                              <MapIcon d={STAR} color="#1a7f37" />
                            </span>
                          ) : (
                            <button onClick={() => pullPlayers(m)} title="Activate: move all players to this map" aria-label="Activate" style={mapIconBtn}>
                              <MapIcon d={STAR_OUTLINE} color="#333" />
                            </button>
                          )}
                          <button
                            disabled={active || live}
                            onClick={() => deleteMap(m)}
                            title={active || live ? "You or the players are on this map" : "Delete this map"}
                            style={{ ...mapIconBtn, color: active || live ? undefined : "#c0392b" }}
                          >
                           <TrashIcon title="Delete map" />
                          </button>
                        </div>
                                                <details style={{ marginTop: 6 }}>
                          <summary style={{ cursor: "pointer", fontSize: 13 }}>Settings</summary>
                          <div style={{ ...row, marginTop: 6 }}>
                            <button
                              disabled={!!busy}
                              onClick={() => {
                                mapUploadId.current = m.id;
                                mapFileRef.current?.click();
                              }}
                            >
                              {m.image ? "Replace picture" : "Upload picture"}
                            </button>
                            {m.image && <button onClick={() => socket.emit("clearMap", m.id)}>Remove picture</button>}
                          </div>
                          <div style={{ ...row, marginTop: 6 }}>
                            <label style={{ fontSize: 13 }}>
                              Squares across{" "}
                              <input
                                type="number" min={10} max={100} style={{ width: 60 }}
                                value={squaresDraft[m.id] ?? String(Math.round(m.w / CELL))}
                                onChange={(e) => setSquaresDraft((d) => ({ ...d, [m.id]: e.target.value }))}
                              />
                            </label>
                            <button onClick={() => applySquares(m)}>Apply</button>
                            <span style={{ fontSize: 12, color: "var(--vtt-subtext, #777)" }}>{Math.round(m.w / CELL)} × {Math.round(m.h / CELL)} squares · {m.w} × {m.h} px</span>
                            <MapScaleRow mapId={m.id} api={mapScales} />
                          </div>
                          <div style={{ fontSize: 11, color: "var(--vtt-subtext, #777)", marginTop: 6 }}>
                            If the picture's own grid does not line up with the game grid, change "Squares across"
                            and press Apply. PNG, JPG or WebP. Large images are resized for you.
                          </div>
                        </details>
                      </div>
                    </div>
                  );
                })}

                {SHOW_PREFABS && <PrefabsList
                  library={library}
                  add={addFromLibrary}
                  duplicate={(x) => socket.emit("libraryDuplicate", { id: x.id }, (r: { error?: string }) => r?.error && setUploadError(r.error))}
                  remove={(x) => socket.emit("libraryDelete", x.id)}
                />}
              </div>
            )}

            {/* GM: invite links and players */}
            {isGm && (
              <div style={show("invite")}>
                <RoomInvite roomId={init.campaign.id ?? ""} hasPassword={!!init.campaign.hasPassword} />

                <div style={{ marginTop: 18, fontWeight: 600 }}>Players ({players.length})</div>
                {players.length === 0 && <div style={{ color: "var(--vtt-subtext, #777)", fontSize: 13 }}>Nobody has joined yet.</div>}
                {players.map((p) => {
                  const own = Object.values(tokens).filter((t) => t.ownerId === p.id).length;
                  return (
                    <div key={p.id} style={{ ...row, borderTop: "1px solid var(--vtt-border, #eee)", marginTop: 6, paddingTop: 6 }}>
                      <input
                        type="color" value={p.color ?? "#888888"} title="Player colour: token ring and 3D dice"
                        aria-label={`Colour of ${p.name}`} style={{ width: 28, height: 24, padding: 0, border: "none", background: "none" }}
                        onChange={(e) => socket.emit("setPlayerColor", { id: p.id, color: e.target.value })}
                      />
                      <span style={{ flex: 1 }}>{p.name}</span>
                      <span style={{ fontSize: 12, color: "var(--vtt-subtext, #777)" }}>{own} token{own === 1 ? "" : "s"}</span>
                      <button onClick={() => removePlayer(p.id, p.name)}>Remove</button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <SafetyAlerts isGm={isGm} />
      <GroupRollLayer isGm={isGm} meId={me.id} />
      <ProfileCardLayer />
      {pwOpen && <ChangePassword onClose={() => setPwOpen(false)} />}
      {/* hidden file pickers (GM) */}
      {isGm && (
        <>
          <input
            ref={mapFileRef} type="file" accept="image/png,image/jpeg,image/webp"
            style={{ display: "none" }} onChange={onMapFile}
          />
          <input
            ref={tokenFileRef} type="file" accept="image/png,image/jpeg,image/webp"
            style={{ display: "none" }} onChange={onTokenFile}
          />
        </>
      )}
    </div>
  );
}