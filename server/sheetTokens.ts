// Tokens that follow a character sheet. No sockets here, so it is easy to test.
// While a token is linked: its HP and max HP come from the sheet, and its owner is the sheet's owner.
import { randomUUID } from "node:crypto";
import type { Campaign, SavedToken, Token } from "./store";
import { rulesetFor } from "./rulesets";
import type { Sheet } from "./store";
import { canView, changeSheet, createSheet, duplicateSheet, ownerOf, portraitOf, sheetsOf, viewOf, type Actor, type Result } from "./sheets";

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const tokensOnAllMaps = (camp: Campaign): Token[] =>
  Object.values(camp.maps ?? {}).flatMap((m) => Object.values(m.tokens));

// Copies HP, max HP and owner from the sheet to the token. Returns true when the token changed.
// A token whose sheet no longer exists is unlinked.
export function pullFromSheet(camp: Campaign, t: Token): boolean {
  if (!t.sheetId) return false;
  const sheet = sheetsOf(camp)[t.sheetId];
  if (!sheet) {
    delete t.sheetId;
    return true;
  }
  const view = viewOf(camp, sheet);
  let changed = false;
  const owner = ownerOf(camp, sheet);
  if (t.ownerId !== owner) {
    t.ownerId = owner;
    changed = true;
  }
  if (view && view.hpMax !== null) {
    const maxHp = clamp(Math.round(view.hpMax), 1, 9999);
    if (t.maxHp !== maxHp) {
      t.maxHp = maxHp;
      changed = true;
    }
  }
  if (view && view.hp !== null) {
    const hp = clamp(Math.round(view.hp), 0, t.maxHp);
    if (t.hp !== hp) {
      t.hp = hp;
      changed = true;
    }
  }
  return changed;
}

// After a sheet changed (or was deleted): update every token that follows it, on every map
export function syncTokens(camp: Campaign, sheetId: string): Token[] {
  const changed: Token[] = [];
  for (const t of tokensOnAllMaps(camp)) if (t.sheetId === sheetId && pullFromSheet(camp, t)) changed.push(t);
  return changed;
}

// GM: make a token follow a sheet (or stop following with null). The token must be on the open map.
export function linkToken(camp: Campaign, tokenId: unknown, sheetId: unknown, actor: Actor): Result<{ token: Token }> {
  if (!actor.isGm) return { error: "Only the GM can do that" };
  const token = typeof tokenId === "string" ? camp.tokens[tokenId] : undefined;
  if (!token) return { error: "That token no longer exists" };
  if (sheetId === null || sheetId === undefined || sheetId === "") {
    delete token.sheetId; // the token keeps its last HP and owner
    return { ok: true, token };
  }
  const sheet = typeof sheetId === "string" ? sheetsOf(camp)[sheetId] : undefined;
  if (!sheet || !canView(camp, sheet, actor)) return { error: "That sheet is not available" };
  token.sheetId = sheet.id;
  const view = viewOf(camp, sheet);
  if (view && view.name.trim()) token.label = view.name.trim().slice(0, 20); // a name to start with; rename freely later
  pullFromSheet(camp, token);
  return { ok: true, token };
}

// The token's HP was edited (on the token, or by an action): the sheet takes the new value.
// Locks apply, so a player cannot get around a locked sheet through the token.
// Afterwards the token shows what the sheet really has. Returns true when the sheet changed.
export function tokenHpToSheet(camp: Campaign, t: Token, hp: number, actor: Actor): boolean {
  if (!t.sheetId) return false;
  const sheet = sheetsOf(camp)[t.sheetId];
  const rs = sheet ? rulesetFor(sheet.engine) : null;
  const hpId = rs?.bindings.hp;
  if (!sheet || !hpId) {
    pullFromSheet(camp, t);
    return false;
  }
  const before = viewOf(camp, sheet)?.hp ?? null;
  let sheetChanged = false;
  if (before !== Math.round(hp)) sheetChanged = "ok" in changeSheet(camp, sheet, { set: hpId, value: Math.round(hp) }, actor);
  pullFromSheet(camp, t);
  return sheetChanged;
}

// GM: copy a saved token. A linked sheet is copied too, and the copy follows the new sheet.
export function duplicateSavedToken(camp: Campaign, id: unknown, maxLibrary: number): Result<{ saved: SavedToken; sheet?: Sheet }> {
  const src = camp.library.find((s) => s.id === id);
  if (!src) return { error: "That saved token no longer exists" };
  if (camp.library.length >= maxLibrary) return { error: `The library can keep ${maxLibrary} tokens at most` };
  const copy: SavedToken = { ...src, id: randomUUID(), label: `${src.label} copy`.slice(0, 20), savedAt: Date.now() };
  delete copy.fromTokenId; // it is a library entry of its own, not tied to a token on a map
  delete copy.sheetId;
  let sheet: Sheet | undefined;
  const from = src.sheetId ? sheetsOf(camp)[src.sheetId] : undefined;
  if (from) {
    const r = duplicateSheet(camp, from);
    if ("error" in r) return r;
    sheet = r.sheet;
    copy.sheetId = sheet.id;
  }
  const at = camp.library.indexOf(src);
  camp.library.splice(at + 1, 0, copy); // right below the original
  return { ok: true, saved: copy, sheet };
}

// GM adds a token with "create character sheet" ticked: a sheet with the token's name (and HP, and player),
// and the token follows it right away. Returns the new sheet, or null when no sheet could be made
// (no game engine chosen, or too many sheets): the token is then simply left as it is.
export function createSheetForToken(camp: Campaign, token: Token): Sheet | null {
  const gm = { id: camp.gmId, isGm: true };
  let r = createSheet(camp, token.ownerId ?? null);
  if (!("sheet" in r) && token.ownerId) r = createSheet(camp, null); // that player left the table
  if (!("sheet" in r)) return null;
  const sheet = r.sheet;
  const set = (id: string, value: string | number | boolean) => changeSheet(camp, sheet, { set: id, value }, gm);
  const rs = rulesetFor(sheet.engine);
  if (rs?.bindings.name) set(rs.bindings.name, token.label);
  if (rs?.bindings.hp && token.maxHp > 0) {
    // the typed HP is the sheet's maximum (the rule set may calculate the maximum otherwise: "manual" overrides)
    if (rs.fields.some((f) => f.id === "hpMaxManualOn")) {
      set("hpMaxManualOn", true);
      set("hpMaxManual", token.maxHp);
    }
    set(rs.bindings.hp, token.maxHp);
  }
  const linked = linkToken(camp, token.id, sheet.id, gm);
  return "error" in linked ? null : sheet;
}

// The picture shown above a roll result: the picture of the token that follows the sheet (the open map first),
// else the sheet's own portrait, else none.
export function rollerImage(camp: Campaign, sheet: Sheet): string | undefined {
  const mine = (t: Token) => t.sheetId === sheet.id && !!t.image;
  const t = Object.values(camp.tokens ?? {}).find(mine) ?? tokensOnAllMaps(camp).find(mine);
  return t?.image || portraitOf(camp, sheet) || undefined;
}
