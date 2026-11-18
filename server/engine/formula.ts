// A small, safe formula language. No eval, no code from the sheet is ever run.
//   numbers, @names, + - * / %, ( ), comparisons (give 1 or 0),
//   floor ceil round abs min max if choose clamp
// Roll formulas may also hold dice: 1d20, 2d6, 2d20kh1, 4d6kl3 ...
import type { DiceGroup, RollPlan } from "./types";

export class FormulaError extends Error {}

export type Node =
  | { t: "num"; v: number }
  | { t: "ref"; name: string }
  | { t: "dice"; g: DiceGroup }
  | { t: "neg"; a: Node }
  | { t: "bin"; op: string; a: Node; b: Node }
  | { t: "call"; fn: string; args: Node[] };

type Tok = { k: "num" | "ref" | "dice" | "id" | "op"; v: string; g?: DiceGroup };

const MAX_LEN = 300;
const MAX_DEPTH = 30;
const MAX_DICE_TOTAL = 100;

function tokenize(src: string): Tok[] {
  if (src.length > MAX_LEN) throw new FormulaError("Formula is too long");
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n") {
      i++;
      continue;
    }
    const rest = src.slice(i);
    let m: RegExpMatchArray | null;
    if (c === "@") {
      m = rest.match(/^@([A-Za-z_][A-Za-z0-9_]*)/);
      if (!m) throw new FormulaError("A name is needed after @");
      out.push({ k: "ref", v: m[1] });
      i += m[0].length;
    } else if ((m = rest.match(/^(\d*)d(\d+)(?:(kh|kl)(\d*))?/i))) {
      const n = m[1] === "" ? 1 : Number(m[1]);
      const sides = Number(m[2]);
      const g: DiceGroup = { n, sides };
      if (m[3]) g.keep = { mode: m[3].toLowerCase() as "kh" | "kl", count: m[4] === "" ? 1 : Number(m[4]) };
      out.push({ k: "dice", v: m[0], g });
      i += m[0].length;
    } else if ((m = rest.match(/^\d+(\.\d+)?/))) {
      out.push({ k: "num", v: m[0] });
      i += m[0].length;
    } else if ((m = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/))) {
      out.push({ k: "id", v: m[0].toLowerCase() });
      i += m[0].length;
    } else if ((m = rest.match(/^(<=|>=|==|!=)/))) {
      out.push({ k: "op", v: m[0] });
      i += 2;
    } else if ("+-*/%(),<>".includes(c)) {
      out.push({ k: "op", v: c });
      i++;
    } else {
      throw new FormulaError(`Unexpected character "${c}"`);
    }
  }
  return out;
}

export function parseFormula(src: string): Node {
  const toks = tokenize(src);
  if (toks.length === 0) throw new FormulaError("The formula is empty");
  let p = 0;
  let depth = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => toks[p]?.k === "op" && toks[p].v === v;

  function expr(): Node {
    if (++depth > MAX_DEPTH) throw new FormulaError("Formula is nested too deeply");
    const n = cmp();
    depth--;
    return n;
  }
  function cmp(): Node {
    const a = add();
    const t = peek();
    if (t && t.k === "op" && ["<", "<=", ">", ">=", "==", "!="].includes(t.v)) {
      p++;
      return { t: "bin", op: t.v, a, b: add() };
    }
    return a;
  }
  function add(): Node {
    let a = mul();
    while (isOp("+") || isOp("-")) {
      const op = toks[p++].v;
      a = { t: "bin", op, a, b: mul() };
    }
    return a;
  }
  function mul(): Node {
    let a = unary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = toks[p++].v;
      a = { t: "bin", op, a, b: unary() };
    }
    return a;
  }
  function unary(): Node {
    if (isOp("-")) {
      p++;
      return { t: "neg", a: unary() };
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return primary();
  }
  function primary(): Node {
    const t = toks[p++];
    if (!t) throw new FormulaError("The formula ends too early");
    if (t.k === "num") return { t: "num", v: Number(t.v) };
    if (t.k === "ref") return { t: "ref", name: t.v };
    if (t.k === "dice") return { t: "dice", g: t.g as DiceGroup };
    if (t.k === "id") {
      if (!isOp("(")) throw new FormulaError(`Use @${t.v} for a value, or ${t.v}( ) for a function`);
      p++;
      const args: Node[] = [];
      if (!isOp(")")) {
        args.push(expr());
        while (isOp(",")) {
          p++;
          args.push(expr());
        }
      }
      if (!isOp(")")) throw new FormulaError('A ")" is missing');
      p++;
      checkCall(t.v, args.length);
      return { t: "call", fn: t.v, args };
    }
    if (t.k === "op" && t.v === "(") {
      const n = expr();
      if (!isOp(")")) throw new FormulaError('A ")" is missing');
      p++;
      return n;
    }
    throw new FormulaError(`Unexpected "${t.v}"`);
  }

  const node = expr();
  if (p < toks.length) throw new FormulaError(`Unexpected "${toks[p].v}"`);
  return node;
}

const ARITY: Record<string, [number, number]> = {
  floor: [1, 1], ceil: [1, 1], round: [1, 1], abs: [1, 1],
  min: [1, 20], max: [1, 20], if: [3, 3], choose: [2, 30], clamp: [3, 3],
};

function checkCall(fn: string, n: number) {
  const a = ARITY[fn];
  if (!a) throw new FormulaError(`Unknown function ${fn}( )`);
  if (n < a[0] || n > a[1]) throw new FormulaError(`${fn}( ) was given ${n} values`);
}

export function collectRefs(n: Node, out: Set<string> = new Set()): Set<string> {
  if (n.t === "ref") out.add(n.name);
  else if (n.t === "neg") collectRefs(n.a, out);
  else if (n.t === "bin") {
    collectRefs(n.a, out);
    collectRefs(n.b, out);
  } else if (n.t === "call") n.args.forEach((a) => collectRefs(a, out));
  return out;
}

export function hasDice(n: Node): boolean {
  if (n.t === "dice") return true;
  if (n.t === "neg") return hasDice(n.a);
  if (n.t === "bin") return hasDice(n.a) || hasDice(n.b);
  if (n.t === "call") return n.args.some(hasDice);
  return false;
}

export type RefFn = (name: string) => number;

function evalNode(n: Node, ref: RefFn): number {
  switch (n.t) {
    case "num":
      return n.v;
    case "ref":
      return ref(n.name);
    case "dice":
      throw new FormulaError("Dice are not allowed in this formula");
    case "neg":
      return -evalNode(n.a, ref);
    case "bin": {
      const a = evalNode(n.a, ref);
      const b = evalNode(n.b, ref);
      switch (n.op) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/":
          if (b === 0) throw new FormulaError("Division by zero");
          return a / b;
        case "%":
          if (b === 0) throw new FormulaError("Division by zero");
          return a % b;
        case "<": return a < b ? 1 : 0;
        case "<=": return a <= b ? 1 : 0;
        case ">": return a > b ? 1 : 0;
        case ">=": return a >= b ? 1 : 0;
        case "==": return a === b ? 1 : 0;
        case "!=": return a !== b ? 1 : 0;
      }
      throw new FormulaError(`Unknown operator ${n.op}`);
    }
    case "call": {
      const f = n.fn;
      if (f === "if") return evalNode(n.args[0], ref) !== 0 ? evalNode(n.args[1], ref) : evalNode(n.args[2], ref);
      const v = n.args.map((a) => evalNode(a, ref));
      switch (f) {
        case "floor": return Math.floor(v[0]);
        case "ceil": return Math.ceil(v[0]);
        case "round": return Math.round(v[0]);
        case "abs": return Math.abs(v[0]);
        case "min": return Math.min(...v);
        case "max": return Math.max(...v);
        case "clamp": return Math.min(Math.max(v[0], v[1]), v[2]);
        case "choose": {
          const i = Math.trunc(v[0]);
          return i >= 0 && i < v.length - 1 ? v[i + 1] : 0;
        }
      }
      throw new FormulaError(`Unknown function ${f}( )`);
    }
  }
}

// Plain maths (derived values, limits). Dice are refused here.
export function evalFormula(src: string, ref: RefFn): number {
  const v = evalNode(parseFormula(src), ref);
  if (!Number.isFinite(v)) throw new FormulaError("The result is not a number");
  return v;
}

// ---------- rolls ----------
// A roll formula is dice groups that are added, plus a number. Everything else is worked out first.
function flatten(n: Node, minus: boolean, groups: DiceGroup[], acc: { mod: number }, ref: RefFn) {
  if (n.t === "bin" && (n.op === "+" || n.op === "-")) {
    flatten(n.a, minus, groups, acc, ref);
    flatten(n.b, n.op === "-" ? !minus : minus, groups, acc, ref);
  } else if (n.t === "neg") {
    flatten(n.a, !minus, groups, acc, ref);
  } else if (n.t === "dice") {
    if (minus) throw new FormulaError("Subtracting dice is not supported yet");
    groups.push({ ...n.g, keep: n.g.keep ? { ...n.g.keep } : undefined });
  } else {
    if (hasDice(n)) throw new FormulaError("Dice can only be added together, not multiplied or put in functions");
    const v = evalNode(n, ref);
    acc.mod += minus ? -v : v;
  }
}

export function notationOf(groups: DiceGroup[], mod: number): string {
  let s = groups.map((g) => `${g.n}d${g.sides}${g.keep ? g.keep.mode + g.keep.count : ""}`).join(" + ");
  if (mod !== 0) s += (mod > 0 ? " + " : " - ") + Math.abs(mod);
  return s;
}

export function planRoll(src: string, ref: RefFn): RollPlan {
  const node = parseFormula(src);
  const groups: DiceGroup[] = [];
  const acc = { mod: 0 };
  flatten(node, false, groups, acc, ref);
  if (groups.length === 0) throw new FormulaError("There is no die in this formula");
  if (groups.length > 8) throw new FormulaError("Too many dice groups (8 at most)");
  let total = 0;
  for (const g of groups) {
    if (!Number.isInteger(g.n) || g.n < 1 || g.n > 100) throw new FormulaError("Roll between 1 and 100 dice");
    if (!Number.isInteger(g.sides) || g.sides < 2 || g.sides > 1000) throw new FormulaError("A die has 2 to 1000 sides");
    if (g.keep && (g.keep.count < 1 || g.keep.count > g.n)) throw new FormulaError("Cannot keep that many dice");
    total += g.n;
  }
  if (total > MAX_DICE_TOTAL) throw new FormulaError("Too many dice in one roll (100 at most)");
  const mod = Math.round(acc.mod);
  return { groups, mod, notation: notationOf(groups, mod) };
}

// Advantage: the first single d20 becomes 2d20 keep highest. Disadvantage: keep lowest.
export function applyAdvantage(plan: RollPlan, mode: "adv" | "dis"): RollPlan {
  const i = plan.groups.findIndex((g) => g.sides === 20 && g.n === 1 && !g.keep);
  if (i < 0) return plan;
  const groups = plan.groups.map((g) => ({ ...g }));
  groups[i] = { n: 2, sides: 20, keep: { mode: mode === "adv" ? "kh" : "kl", count: 1 } };
  return { groups, mod: plan.mod, notation: notationOf(groups, plan.mod) };
}
