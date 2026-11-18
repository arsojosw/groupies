// Rolls the dice of a roll plan. The server is the only place dice are rolled.
import type { RollPlan } from "./types";

// Same shape as the Roll saved in a chat message (store.ts), plus optional extras for multi-group rolls
export type Rolled = {
  formula: string;
  rolls: number[]; // every die, group after group
  sides: number; // sides of the dice when they are all the same, else 0 (so the 3D dice stay off)
  keep: boolean[]; // false = rolled but dropped (advantage, keep highest...)
  total: number;
  mod: number;
  label?: string;
  groups: { n: number; sides: number; rolls: number[] }[];
};

export function rollPlan(plan: RollPlan, rnd: () => number = Math.random): Rolled {
  const rolls: number[] = [];
  const keep: boolean[] = [];
  const groups: Rolled["groups"] = [];
  let total = plan.mod;
  for (const g of plan.groups) {
    const dice = Array.from({ length: g.n }, () => 1 + Math.floor(rnd() * g.sides));
    const order = dice.map((_, i) => i).sort((a, b) => (g.keep?.mode === "kl" ? dice[a] - dice[b] : dice[b] - dice[a]));
    const kept = new Set(g.keep ? order.slice(0, g.keep.count) : order);
    dice.forEach((v, i) => {
      rolls.push(v);
      keep.push(kept.has(i));
      if (kept.has(i)) total += v;
    });
    groups.push({ n: g.n, sides: g.sides, rolls: dice });
  }
  const same = plan.groups.every((g) => g.sides === plan.groups[0].sides);
  return {
    formula: plan.notation, rolls, sides: same ? plan.groups[0].sides : 0, keep, total, mod: plan.mod, groups,
  };
}
