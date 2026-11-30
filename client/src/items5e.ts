// D&D 5e items from the self-hosted 5e.tools data:
//   /data/items-base.json  (mundane weapons, armor, tools: "baseitem")
//   /data/items.json       (gear, packs, potions, magic items: "item")
// Turns an item into a row for the sheet's Items list (name, qty, weight, consumable, attack/damage/heal rolls, notes),
// and reads a class's or background's "starting equipment" (A / B choices) into item rows and coins.
import { entriesText, isSrd, stripTags, type Val } from "./importDnd5e";

type Any = Record<string, any>;
export type ItemData = { items: Any[]; byKey: Map<string, Any>; byName: Map<string, Any[]> };

async function getJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url);
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    return await r.json();
  } catch {
    return null;
  }
}

const key = (name: string, source: string) => `${name.toLowerCase()}|${source.toLowerCase()}`;

let cache: Promise<ItemData> | null = null;
export function loadItems(): Promise<ItemData> {
  cache ??= (async () => {
    const [base, more] = await Promise.all([getJson("/data/items-base.json"), getJson("/data/items.json")]);
    const raw: Any[] = [...(base?.baseitem ?? []), ...(more?.item ?? []), ...(more?.itemGroup ?? [])].filter((i) => i && typeof i.name === "string" && typeof i.source === "string");
    const byKey = new Map<string, Any>();
    for (const i of raw) if (!byKey.has(key(i.name, i.source))) byKey.set(key(i.name, i.source), i);
    // copies ("_copy") and magic versions of a base item ("baseItem": "longsword|phb") get the missing fields from it
    const full = (i: Any, depth = 0): Any => {
      if (depth > 4) return i;
      let out = i;
      if (i._copy?.name) {
        const b = byKey.get(key(String(i._copy.name), String(i._copy.source ?? i.source)));
        if (b) {
          const { _copy, _mod, ...own } = i;
          void _copy; void _mod;
          out = { ...full(b, depth + 1), ...own, srd: own.srd, srd52: own.srd52 };
        }
      }
      if (typeof out.baseItem === "string") {
        const [n, s] = out.baseItem.split("|");
        const b = byKey.get(key(n, s || "dmg")) ?? byKey.get(key(n, "phb")) ?? byKey.get(key(n, "xphb"));
        if (b) {
          const keep = { ...out };
          out = { ...b, ...keep, entries: keep.entries ?? b.entries, value: keep.value, srd: keep.srd, srd52: keep.srd52, _base: b.name };
        }
      }
      return out;
    };
    const items = raw.map((i) => full(i));
    byKey.clear();
    const byName = new Map<string, Any[]>();
    for (const i of items) {
      if (!byKey.has(key(i.name, i.source))) byKey.set(key(i.name, i.source), i);
      const n = i.name.toLowerCase();
      byName.set(n, [...(byName.get(n) ?? []), i]);
    }
    return { items, byKey, byName };
  })();
  return cache;
}

// "longsword|phb" -> the item (5e.tools' own default book for a reference without one is the DMG)
export function findItem(d: ItemData, ref: string): Any | null {
  const [n, s] = ref.split("|").map((x) => x.trim());
  if (!n) return null;
  if (s) return d.byKey.get(key(n, s)) ?? null;
  return d.byKey.get(key(n, "dmg")) ?? d.byKey.get(key(n, "phb")) ?? d.byKey.get(key(n, "xphb")) ?? d.byName.get(n.toLowerCase())?.[0] ?? null;
}

const TYPES: Record<string, string> = {
  M: "Melee weapon", R: "Ranged weapon", A: "Ammunition", AF: "Ammunition", LA: "Light armor", MA: "Medium armor", HA: "Heavy armor",
  S: "Shield", G: "Adventuring gear", AT: "Artisan's tools", T: "Tool", GS: "Gaming set", INS: "Musical instrument", P: "Potion",
  SC: "Scroll", RG: "Ring", RD: "Rod", WD: "Wand", SCF: "Spellcasting focus", MNT: "Mount", TAH: "Tack and harness", VEH: "Vehicle",
  SHP: "Ship", AIR: "Airship", FD: "Food and drink", TG: "Trade good", EXP: "Explosive", OTH: "Other", $: "Treasure",
  $A: "Art object", $C: "Coins", $G: "Gemstone", TB: "Trade bar", GV: "Generic variant",
};
const PROPS: Record<string, string> = {
  "2H": "two-handed", A: "ammunition", AF: "ammunition", BF: "burst fire", F: "finesse", H: "heavy", L: "light", LD: "loading",
  R: "reach", RLD: "reload", S: "special", T: "thrown", V: "versatile",
};
const DMG: Record<string, string> = {
  A: "acid", B: "bludgeoning", C: "cold", F: "fire", I: "poison", L: "lightning", N: "necrotic", O: "force", P: "piercing",
  R: "radiant", S: "slashing", T: "thunder", Y: "psychic",
};
const code = (v: unknown) => String(v ?? "").split("|")[0];
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export function typeOf(i: Any): string {
  const t = code(i.type);
  if (TYPES[t]) return TYPES[t];
  if (i.wondrous) return "Wondrous item";
  if (i.weapon || i.weaponCategory) return "Weapon";
  if (i.armor) return "Armor";
  return "Item";
}
export const rarityOf = (i: Any) => (i.rarity && i.rarity !== "none" && i.rarity !== "unknown" ? String(i.rarity) : "");
export function price(cp: number): string {
  if (!cp) return "";
  if (cp >= 100 && cp % 100 === 0) return `${cp / 100} gp`;
  if (cp >= 10 && cp % 10 === 0) return `${cp / 10} sp`;
  return `${cp} cp`;
}
const bonusNum = (v: unknown) => {
  const n = parseInt(String(v ?? "").replace(/\s/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
};
const plusMinus = (n: number) => (n ? ` ${n > 0 ? "+" : "-"} ${Math.abs(n)}` : "");

export function isWeapon(i: Any) {
  return !!(i.weapon || i.weaponCategory || i.dmg1) && !!i.dmg1;
}
export function isConsumable(i: Any) {
  const t = code(i.type);
  return ["P", "SC", "A", "AF", "FD", "EXP"].includes(t) || (Array.isArray(i.miscTags) && (i.miscTags.includes("CNS") || i.miscTags.includes("FOD")));
}

// One line about the item, for lists: "Martial melee weapon · 1d8 slashing · versatile (1d10) · 15 gp"
export function summary(i: Any): string {
  const parts: string[] = [];
  const cat = i.weaponCategory ? `${i.weaponCategory} ${typeOf(i).toLowerCase()}` : typeOf(i);
  parts.push(cat.charAt(0).toUpperCase() + cat.slice(1));
  const r = rarityOf(i);
  if (r) parts.push(r + (i.reqAttune ? " (attunement)" : ""));
  if (i.dmg1) parts.push(`${i.dmg1} ${DMG[code(i.dmgType)] ?? ""}`.trim());
  if (typeof i.ac === "number") parts.push(code(i.type) === "S" ? `AC +${i.ac}` : `AC ${i.ac}${code(i.type) === "LA" ? " + Dex" : code(i.type) === "MA" ? " + Dex (max 2)" : ""}`);
  const props = (Array.isArray(i.property) ? i.property : [])
    .map((p: unknown) => (p && typeof p === "object" ? code((p as Any).uid) : code(p)))
    .map((p: string) => (p === "V" && i.dmg2 ? `versatile (${i.dmg2})` : p === "T" || (p === "A" && i.range) ? `${PROPS[p]} (${i.range ?? ""} ft)` : PROPS[p] ?? p));
  if (props.length) parts.push(props.join(", "));
  if (Array.isArray(i.mastery) && i.mastery.length) parts.push(`mastery: ${i.mastery.map(code).join(", ")}`);
  if (i.bonusWeapon) parts.push(`${i.bonusWeapon} to attack and damage`);
  if (i.bonusAc) parts.push(`${i.bonusAc} AC`);
  if (i.weight) parts.push(`${i.weight} lb`);
  const p = price(num(i.value));
  if (p) parts.push(p);
  return parts.filter(Boolean).join(" · ");
}

// The item as a row of the sheet's Items list
export function itemRow(i: Any, qty = 1, displayName?: string): Record<string, Val> {
  const row: Record<string, Val> = {
    name: clip(stripTags(displayName ? displayName.charAt(0).toUpperCase() + displayName.slice(1) : i.name), 80),
    qty: Math.max(0, Math.min(9999, Math.round(qty))),
    weight: Math.max(0, Math.min(9999, num(i.weight))),
  };
  if (isConsumable(i)) row.consumable = true;
  if (isWeapon(i)) {
    const props = (Array.isArray(i.property) ? i.property : []).map((p: unknown) => (p && typeof p === "object" ? code((p as Any).uid) : code(p)));
    const ranged = code(i.type) === "R";
    const mod = props.includes("F") ? "max(@str_mod, @dex_mod)" : ranged ? "@dex_mod" : "@str_mod";
    const b = bonusNum(i.bonusWeapon) + bonusNum(i.bonusWeaponAttack);
    const bd = bonusNum(i.bonusWeapon) + bonusNum(i.bonusWeaponDamage);
    row.attack = `1d20 + ${mod} + @pb${plusMinus(b)}`;
    row.damage = /^\d+d\d+$/.test(String(i.dmg1)) ? `${i.dmg1} + ${mod}${plusMinus(bd)}` : `${Math.max(1, parseInt(String(i.dmg1), 10) || 1)} + ${mod}${plusMinus(bd)}`;
  }
  // potions and the like: "regain {@dice 2d4 + 2} hit points"
  const txt = JSON.stringify(i.entries ?? "");
  const heal = /regains?\s+(?:a number of\s+)?(?:hit points equal to\s+)?\{@dice ([^}|]+)[^}]*\}\s*(?:\{@variantrule\s+)?hit points/i.exec(txt);
  if (heal) row.heal = heal[1].trim();
  const desc = entriesText([...(i.entries ?? []), ...(i.additionalEntries ?? [])]);
  row.notes = clip([summary(i), desc].filter(Boolean).join("\n"), 1000);
  return row;
}

// ---------------------------------------------------------------- starting equipment
export type EquipOption = { key: string; label: string; refs: unknown[] };
export type EquipGroup = { options: EquipOption[] }; // one option = fixed, more = a choice

const EQUIP_TYPES: Record<string, string> = {
  weaponSimple: "a simple weapon", weaponMartial: "a martial weapon", weaponSimpleMelee: "a simple melee weapon",
  weaponMartialMelee: "a martial melee weapon", weaponSimpleRanged: "a simple ranged weapon", weaponMartialRanged: "a martial ranged weapon",
  instrumentMusical: "a musical instrument", toolArtisan: "artisan's tools", setGaming: "a gaming set",
  focusSpellcastingArcane: "an arcane focus", focusSpellcastingDruidic: "a druidic focus", focusSpellcastingHoly: "a holy symbol",
};
const refName = (r: unknown): string => {
  if (typeof r === "string") return stripTags(r.split("|")[0]);
  const o = (r ?? {}) as Any;
  if (typeof o.value === "number") return price(o.value).toUpperCase();
  const q = num(o.quantity, 1) > 1 ? `${o.quantity} ` : "";
  if (o.item) return q + stripTags(o.displayName ?? String(o.item).split("|")[0]);
  if (o.special) return q + stripTags(String(o.special));
  if (o.equipmentType) return EQUIP_TYPES[o.equipmentType] ?? String(o.equipmentType);
  return "";
};
const titleCase = (s: string) => s.replace(/(^|[\s(\/-])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());

// class: startingEquipment.defaultData; background: startingEquipment (both: [{ "_": [...] } | { a: [...], b: [...] }])
export function equipmentOf(e: Any): EquipGroup[] {
  const se = e?.startingEquipment;
  const data: unknown = Array.isArray(se) ? se : se?.defaultData;
  if (!Array.isArray(data)) return [];
  const out: EquipGroup[] = [];
  for (const g of data as Any[]) {
    if (!g || typeof g !== "object") continue;
    const options = Object.entries(g)
      .filter(([, v]) => Array.isArray(v))
      .map(([k, v]) => ({
        key: k,
        label: `${k === "_" ? "" : `(${k.toUpperCase()}) `}${(v as unknown[]).map(refName).filter(Boolean).map(titleCase).join(", ")}`,
        refs: v as unknown[],
      }));
    if (options.length) out.push({ options });
  }
  return out;
}

export type EquipPlan = { rows: Record<string, Val>[]; cp: number; todo: string[]; missing: string[] };
// choice: group index -> option key (a group without a choice uses its first option)
export function planEquipment(d: ItemData | null, groups: EquipGroup[], choice: Record<number, string>): EquipPlan {
  const out: EquipPlan = { rows: [], cp: 0, todo: [], missing: [] };
  groups.forEach((g, gi) => {
    const opt = g.options.find((o) => o.key === choice[gi]) ?? g.options[0];
    for (const r of opt?.refs ?? []) {
      const o: Any = typeof r === "string" ? { item: r } : (r as Any) ?? {};
      const qty = Math.max(1, num(o.quantity, 1));
      if (typeof o.value === "number") { out.cp += o.value; continue; }
      if (typeof o.containsValue === "number") out.cp += o.containsValue;
      if (o.equipmentType) { out.todo.push(EQUIP_TYPES[o.equipmentType] ?? String(o.equipmentType)); continue; }
      if (o.special) {
        out.rows.push({ name: clip(titleCase(stripTags(String(o.special))), 80), qty, weight: 0, notes: typeof o.worthValue === "number" ? `Worth ${price(o.worthValue)}` : "" });
        continue;
      }
      if (typeof o.item === "string") {
        const it = d ? findItem(d, o.item) : null;
        if (it) out.rows.push(itemRow(it, qty, o.displayName));
        else {
          out.missing.push(o.item.split("|")[0]);
          out.rows.push({ name: clip(titleCase(stripTags(o.displayName ?? o.item.split("|")[0])), 80), qty, weight: 0 });
        }
      }
    }
  });
  return out;
}

// copper pieces added to the sheet's coins: gp / sp / cp
export function coinChanges(cp: number, values: Record<string, unknown>): [string, Val][] {
  if (cp <= 0) return [];
  const gp = Math.floor(cp / 100), sp = Math.floor((cp % 100) / 10), c = cp % 10;
  const out: [string, Val][] = [];
  if (gp) out.push(["gp", num(values.gp) + gp]);
  if (sp) out.push(["sp", num(values.sp) + sp]);
  if (c) out.push(["cp", num(values.cp) + c]);
  return out;
}

export { isSrd };

// Items tab: one item added to a sheet
export function planItem(i: Any, qty: number): import("./importDnd5e").ImportPlan {
  const row = itemRow(i, qty);
  const lines: [string, string][] = [["Item", `${row.qty} × ${row.name} (${i.source})`], ["Details", summary(i)]];
  if (row.attack) lines.push(["Rolls", `Attack ${row.attack}; Damage ${row.damage}`]);
  if (row.heal) lines.push(["Heal", String(row.heal)]);
  if (row.consumable) lines.push(["Consumable", "yes: the Use button takes 1 from Qty"]);
  const warnings: string[] = [];
  if (!isSrd(i)) warnings.unshift(`Not SRD: "${i.name}" (${i.source}) is not part of the SRD 5.1 or 5.2. Fine for your own table, but do not share or publish it.`);
  if (row.attack) warnings.push("The attack roll counts the character as proficient with the weapon; edit it on the sheet if not.");
  if (typeof i.ac === "number") warnings.push("Armor and shields don't change AC by themselves: set AC on the Setup tab.");
  if (i.reqAttune) warnings.push("Needs attunement.");
  return { kind: "statgen", title: `5e.tools item: ${i.name}`, lines, warnings, set: [], lists: { items: [row] } };
}
