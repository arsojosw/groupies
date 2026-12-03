// How each particle effect looks. Sizes and speeds are in map pixels (40 px = one square), times in ms.
export type Preset = {
  colors: string[];
  rate: number; // areas: particles per second per square; points: particles per second
  life: [number, number];
  size: [number, number];
  speed: [number, number];
  dir?: number; // direction in radians (0 = right, -PI/2 = up); none = any direction
  spread?: number; // around dir
  gravity?: number; // px/s² (negative = rises)
  drag?: number; // share of speed lost per second (0..1)
  grow?: number; // size at the end of life / size at birth
  blend?: GlobalCompositeOperation;
  alpha?: number; // top opacity
  blink?: boolean; // fireflies
  orbit?: boolean; // portal: circles in toward the centre
  wander?: number; // random steering per second
  bolts?: number; // lightning: bolts per second
  underlay?: string; // a colour laid over the whole area (darkness)
  waves?: number; // shock waves per second in an area (thunder, force, psychic): rings that grow and fade
  waveColor?: string;
  maxPerSource?: number;
};

// Shape effects, grouped by D&D damage type. Ids of the older ones stay (frost = Cold, poison = Poison), so saved shapes keep them.
export const FX_GROUPS = ["Elemental damage", "Magical damage", "Other"] as const;
export const AREA_FX: { id: string; label: string; icon: string; group: (typeof FX_GROUPS)[number] }[] = [
  { id: "acid", label: "Acid", icon: "🧪", group: "Elemental damage" },
  { id: "frost", label: "Cold", icon: "❄️", group: "Elemental damage" },
  { id: "fire", label: "Fire", icon: "🔥", group: "Elemental damage" },
  { id: "lightning", label: "Lightning", icon: "⚡", group: "Elemental damage" },
  { id: "poison", label: "Poison", icon: "☠️", group: "Elemental damage" },
  { id: "thunder", label: "Thunder", icon: "🔊", group: "Elemental damage" },
  { id: "force", label: "Force", icon: "🔷", group: "Magical damage" },
  { id: "necrotic", label: "Necrotic", icon: "💀", group: "Magical damage" },
  { id: "psychic", label: "Psychic", icon: "🧠", group: "Magical damage" },
  { id: "radiant", label: "Radiant", icon: "☀️", group: "Magical damage" },
  { id: "darkness", label: "Darkness", icon: "🌑", group: "Other" },
  { id: "healing", label: "Healing light", icon: "✨", group: "Other" },
];
export const FX_MODES: { id: string; label: string; hint: string }[] = [
  { id: "burst", label: "Burst", hint: "Plays for about 2 seconds; the shape stays" },
  { id: "fade", label: "Burst, then remove", hint: "Plays, then the shape is removed after 3 seconds" },
  { id: "lasting", label: "Lasting", hint: "Keeps playing until you delete the shape" },
];
export const TOKEN_FX: { id: string; label: string; icon: string }[] = [
  { id: "burning", label: "Burning", icon: "🔥" },
  { id: "poisoned", label: "Poisoned", icon: "🤢" },
  { id: "frozen", label: "Frozen", icon: "🧊" },
  { id: "blessed", label: "Blessed", icon: "🌟" },
  { id: "invisible", label: "Invisible", icon: "👻" },
  { id: "paralyzed", label: "Stunned", icon: "⚡" }, // electric bolts (the id stays, so saved tokens keep it)
  { id: "concentration", label: "Hexed", icon: "🧿" }, // id kept from before ("Concentration"), so saved tokens keep it
  { id: "torch", label: "Torch", icon: "🔥" }, // a small torch flame at the token's top left corner
];
export const EMITTERS: { id: string; label: string; icon: string }[] = [
  { id: "torch", label: "Torch / brazier", icon: "🔥" },
  { id: "smoke", label: "Campfire smoke", icon: "💨" },
  { id: "fireflies", label: "Fireflies", icon: "✨" },
  { id: "spray", label: "Waterfall spray", icon: "💧" },
  { id: "lava", label: "Lava bubbles", icon: "🌋" },
  { id: "portal", label: "Magic portal", icon: "🌀" },
  { id: "dust", label: "Dust in light", icon: "☀️" },
];

const UP = -Math.PI / 2;
export const PRESETS: Record<string, Preset> = {
  // ---------- spell areas ----------
  fire: { colors: ["#ffdd55", "#ff9a1f", "#ff5a1a", "#d62a10"], rate: 9, life: [500, 1100], size: [5, 12], speed: [15, 45], dir: UP, spread: 0.8, gravity: -40, drag: 0.6, grow: 0.3, blend: "lighter", alpha: 0.9 },
  frost: { colors: ["#ffffff", "#d6f3ff", "#9fd8ff"], rate: 6, life: [900, 1800], size: [2, 5], speed: [5, 20], drag: 0.5, wander: 25, blend: "lighter", alpha: 0.9 },
  lightning: { colors: ["#ffffff", "#cfe8ff", "#8fc4ff"], rate: 8, life: [150, 400], size: [1.5, 3.5], speed: [40, 120], drag: 0.8, blend: "lighter", bolts: 10 },
  acid: { colors: ["#c7ff4a", "#8be22b", "#4caf1f"], rate: 5, life: [600, 1300], size: [3, 7], speed: [5, 25], dir: UP, spread: 1.2, gravity: 30, drag: 0.4, grow: 1.3, alpha: 0.8 },
  poison: { colors: ["#7fbf3f", "#9b59b6", "#5d8a2e"], rate: 2.2, life: [1600, 2800], size: [14, 26], speed: [3, 12], drag: 0.3, wander: 10, grow: 1.6, alpha: 0.35 },
  darkness: { colors: ["#000000", "#1b1030", "#101010"], rate: 2, life: [1500, 2600], size: [16, 28], speed: [2, 10], wander: 8, grow: 1.4, alpha: 0.5, underlay: "rgba(0,0,0,0.55)" },
  thunder: { colors: ["#ffffff", "#c9d6ff", "#9aa8ff"], rate: 4, life: [250, 600], size: [1.5, 3.5], speed: [60, 150], drag: 0.85, blend: "lighter", alpha: 0.9, waves: 3, waveColor: "#d6deff" },
  force: { colors: ["#e6f0ff", "#9fb8ff", "#7f7bff"], rate: 4, life: [700, 1400], size: [2, 4], speed: [5, 20], wander: 15, blend: "lighter", alpha: 0.85, waves: 1.2, waveColor: "#8fa6ff", underlay: "rgba(120,140,255,0.13)" },
  necrotic: { colors: ["#3b5d2e", "#1c2b14", "#6b2f6b", "#0d0d0d"], rate: 3, life: [1200, 2400], size: [8, 18], speed: [3, 12], dir: UP, spread: 0.6, gravity: -8, grow: 1.5, wander: 6, alpha: 0.55, underlay: "rgba(25,35,15,0.35)" },
  psychic: { colors: ["#ff7ad9", "#c77dff", "#ffd1f3"], rate: 5, life: [900, 1700], size: [2, 5], speed: [10, 30], wander: 30, blend: "lighter", alpha: 0.9, waves: 1.5, waveColor: "#e08bff" },
  radiant: { colors: ["#fffbe0", "#ffe27a", "#ffffff", "#ffd34d"], rate: 6, life: [700, 1400], size: [2, 5], speed: [15, 40], dir: UP, spread: 0.4, gravity: -20, drag: 0.3, blend: "lighter", alpha: 1, underlay: "rgba(255,236,150,0.2)" },
  healing: { colors: ["#fff6b0", "#b9ff9c", "#ffffff", "#7dffb2"], rate: 5, life: [900, 1700], size: [2, 5], speed: [10, 30], dir: UP, spread: 0.5, gravity: -15, drag: 0.4, blend: "lighter", alpha: 0.95 },
  // ---------- token effects (rate per second for one 1x1 token) ----------
  burning: { colors: ["#ffdd55", "#ff9a1f", "#ff5a1a"], rate: 26, life: [400, 900], size: [3, 7], speed: [10, 30], dir: UP, spread: 0.6, gravity: -50, drag: 0.5, grow: 0.3, blend: "lighter", alpha: 0.9 },
  poisoned: { colors: ["#8be22b", "#5d8a2e", "#c7ff4a"], rate: 10, life: [700, 1400], size: [2, 5], speed: [5, 15], dir: UP, spread: 0.6, gravity: -10, grow: 1.5, alpha: 0.8 },
  frozen: { colors: ["#ffffff", "#bfe9ff", "#86ccff"], rate: 12, life: [700, 1400], size: [1.5, 4], speed: [2, 10], drag: 0.6, wander: 15, blend: "lighter", alpha: 0.9 },
  blessed: { colors: ["#fff3a0", "#ffd84a", "#ffffff"], rate: 12, life: [900, 1600], size: [1.5, 3.5], speed: [8, 20], dir: UP, spread: 0.4, gravity: -12, blend: "lighter", alpha: 0.95 },
  invisible: { colors: ["#ffffff", "#d9e8ff"], rate: 14, life: [500, 1000], size: [1, 2.5], speed: [2, 8], wander: 30, blend: "lighter", alpha: 0.6 },
  paralyzed: { colors: ["#ffffff", "#fff59d", "#8fd3ff", "#5aa9ff"], rate: 22, life: [120, 320], size: [1.2, 3], speed: [30, 90], drag: 0.85, blend: "lighter", alpha: 1, bolts: 5 },
  concentration: { colors: ["#b14dff", "#6a1b9a", "#3ddc84", "#e1bee7"], rate: 10, life: [800, 1300], size: [1.5, 3], speed: [0, 0], orbit: true, blend: "lighter", alpha: 0.9 },
  aura: { colors: ["#ffffff"], rate: 10, life: [1200, 2000], size: [1.5, 3], speed: [2, 6], wander: 6, blend: "lighter", alpha: 0.7 },
  // ---------- map emitters (rate per second at size 1) ----------
  torch: { colors: ["#ffe27a", "#ffa630", "#ff6a1a", "#ff3b0f"], rate: 40, life: [350, 800], size: [3, 8], speed: [15, 40], dir: UP, spread: 0.35, gravity: -60, drag: 0.5, grow: 0.25, blend: "lighter", alpha: 0.9 },
  smoke: { colors: ["#9a9a9a", "#7a7a7a", "#b5b5b5"], rate: 7, life: [2500, 4200], size: [7, 12], speed: [8, 18], dir: UP, spread: 0.35, gravity: -6, drag: 0.2, wander: 8, grow: 3.2, alpha: 0.35 },
  fireflies: { colors: ["#eaff7a", "#c9ff4a", "#fff7a0"], rate: 3, life: [3000, 6000], size: [1.5, 3], speed: [3, 10], wander: 20, blink: true, blend: "lighter", alpha: 1, maxPerSource: 25 },
  spray: { colors: ["#ffffff", "#d8f1ff", "#a9dcff"], rate: 45, life: [600, 1100], size: [1.5, 4], speed: [40, 90], dir: UP, spread: 0.9, gravity: 160, drag: 0.2, blend: "lighter", alpha: 0.8 },
  lava: { colors: ["#ffcc33", "#ff7a1a", "#e8360c"], rate: 10, life: [500, 1100], size: [3, 8], speed: [10, 30], dir: UP, spread: 0.5, gravity: 60, grow: 1.6, blend: "lighter", alpha: 0.9 },
  portal: { colors: ["#c39bff", "#7d4dff", "#5ae0ff", "#ffffff"], rate: 40, life: [900, 1500], size: [1.5, 4], speed: [0, 0], orbit: true, blend: "lighter", alpha: 0.95 },
  dust: { colors: ["#fff3c4", "#ffe08a", "#ffffff"], rate: 8, life: [3000, 5500], size: [0.8, 2], speed: [2, 6], dir: Math.PI / 4, spread: 0.6, wander: 4, blend: "lighter", alpha: 0.8, maxPerSource: 60 },
};
// How far around its point an emitter spreads (map px, at size 1)
export const EMITTER_RADIUS: Record<string, number> = { torch: 6, smoke: 8, fireflies: 70, spray: 12, lava: 40, portal: 34, dust: 60 };
