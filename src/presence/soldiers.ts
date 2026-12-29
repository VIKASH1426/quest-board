// Agent → soldier (name, silhouette, aura). Browser-safe.
// The four named soldiers come from the design (A5); any other agent gets a default by its model,
// and a name from a small list of original names, derived from the agent's name (same every time).
export type Silhouette = "swift" | "knight" | "warden";

export const AURA: Record<Silhouette, { token: string; hex: string }> = {
  swift: { token: "var(--color-aura-swift)", hex: "#5fd3c8" },
  knight: { token: "var(--color-aura-knight)", hex: "#a98bff" },
  warden: { token: "var(--color-aura-warden)", hex: "#ff9a4d" },
};

export const NAMED: Record<string, { name: string; silhouette: Silhouette }> = {
  brain: { name: "The Warden", silhouette: "warden" },
  "quick-fixer": { name: "Flicker", silhouette: "swift" },
  "test-runner": { name: "Sentry", silhouette: "swift" },
  implementer: { name: "Bastion", silhouette: "knight" },
  reviewer: { name: "Arbiter", silhouette: "knight" },
};

/** Original names for the rest of the legion (no borrowed characters). */
export const DEFAULT_NAMES = [
  "Ashveil", "Gloam", "Morrow", "Vesper", "Thistle", "Sable", "Wren", "Corvin",
  "Briar", "Nocturne", "Tallow", "Hollin", "Marrow", "Lumen", "Cairn", "Duskin",
];

export function silhouetteFor(model: string | undefined): Silhouette {
  const m = (model ?? "").toLowerCase();
  if (m.includes("haiku")) return "swift";
  if (m.includes("opus")) return "warden";
  return "knight";
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Default names for unnamed agents: each starts at hash(name) in DEFAULT_NAMES and takes the next
 * free one. Agents are taken in sorted order, so the same roster always gives the same names.
 */
export function defaultNames(agents: string[]): Record<string, string> {
  const used = new Set(Object.values(NAMED).map((n) => n.name));
  const out: Record<string, string> = {};
  for (const a of [...agents].sort()) {
    if (NAMED[a]) continue;
    let i = hash(a) % DEFAULT_NAMES.length;
    for (let k = 0; k < DEFAULT_NAMES.length && used.has(DEFAULT_NAMES[i]); k++) i = (i + 1) % DEFAULT_NAMES.length;
    const name = used.has(DEFAULT_NAMES[i]) ? `Shade ${a}` : DEFAULT_NAMES[i];
    used.add(name);
    out[a] = name;
  }
  return out;
}

export interface Soldier {
  agent: string;
  name: string;
  silhouette: Silhouette;
  aura: string; // hex
  model: string;
}

/** Every agent in the roster as a soldier. `overrides` = names Vikash set in the Skins panel (or a skin's displayName). */
export function buildSoldiers(roster: Record<string, string>, overrides: Record<string, string> = {}): Record<string, Soldier> {
  const defaults = defaultNames(Object.keys(roster));
  const out: Record<string, Soldier> = {};
  for (const [agent, model] of Object.entries(roster)) {
    const named = NAMED[agent];
    const silhouette = named?.silhouette ?? silhouetteFor(model);
    const name = overrides[agent]?.trim() || named?.name || defaults[agent];
    out[agent] = { agent, name, silhouette, aura: AURA[silhouette].hex, model };
  }
  return out;
}

/** A soldier for an agent the roster doesn't know (e.g. "general-purpose"). */
export function fallbackSoldier(agent: string): Soldier {
  return { agent, name: `Shade ${agent}`, silhouette: "knight", aura: AURA.knight.hex, model: "unknown" };
}
