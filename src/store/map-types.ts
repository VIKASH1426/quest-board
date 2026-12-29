// The project map's vocabulary (step 21). No server imports, so the browser (map page) can use it too.

/** flow = what a person does, step by step; quest = a piece of work; decision = a choice and its reason. */
export const MAP_KINDS = ["flow", "quest", "decision"] as const;
export type MapKind = (typeof MAP_KINDS)[number];

/**
 * draft = proposed or changed since the last approval. approved = Vikash approved the map with it.
 * done / checked_ok / checked_fail describe progress: a quest is done when its quest is merged; a flow
 * is done when all its quests are, then checked_ok / checked_fail after the PM checks it.
 */
export const MAP_STATUSES = ["draft", "approved", "done", "checked_ok", "checked_fail"] as const;
export type MapStatus = (typeof MAP_STATUSES)[number];

/** serves: quest → flow. uses: quest → decision. depends_on: quest → quest (do that one first). */
export const MAP_LINK_KINDS = ["serves", "uses", "depends_on"] as const;
export type MapLinkKind = (typeof MAP_LINK_KINDS)[number];

/** Who wrote a PM chat line. flag = the brain says the map is wrong; check = a PM check result; note = the board itself. */
export const PM_ROLES = ["vikash", "pm", "flag", "check", "note"] as const;
export type PmRole = (typeof PM_ROLES)[number];

export interface MapItem {
  id: number;
  project: string;
  kind: MapKind;
  title: string;
  why: string;
  details: string;
  /** Flows: "how we'll know it works", e.g. "enter $100, 10% tip, 3 people → $36.67, $36.67, $36.66". */
  acceptance: string | null;
  status: MapStatus;
  quest_id: number | null;
  /** Flows: what the last PM check saw. */
  check_note: string | null;
  checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MapLink {
  from_id: number;
  to_id: number;
  kind: MapLinkKind;
  status: "draft" | "approved";
  created_at: string;
}

export interface PmMessage {
  id: number;
  project: string;
  role: PmRole;
  text: string;
  cost_usd_est: number | null;
  created_at: string;
}

export interface PmCheck {
  id: number;
  project: string;
  /** null = the whole project. */
  flow_id: number | null;
  trigger: "auto" | "manual";
  status: "queued" | "running" | "done" | "failed";
  summary: string | null;
  cost_usd_est: number | null;
  created_at: string;
  finished_at: string | null;
}

/** A map item as the UI shows it: with its live status (from its quest) and its quest's board status. */
export type LiveItem = MapItem & { live: MapStatus; quest_status: string | null };

export interface MapView {
  project: string;
  items: LiveItem[];
  links: MapLink[];
  /** Draft items or links waiting for Vikash's approval. */
  drafts: number;
  autoCheck: boolean;
  /** The quest the map suggests doing next (dependencies done, not started), with a one-line why. */
  next: { questId: number; itemId: number; title: string; why: string } | null;
  checks: PmCheck[];
  /** The brain's map flags on this map's quests, newest first (step 21.6). */
  flags: { questId: number; itemId: number; text: string; ts: string }[];
}

/** Short labels used in item references: F3 (flow), Q7 (quest), D2 (decision). */
export const refOf = (i: Pick<MapItem, "id" | "kind">) => `${i.kind === "flow" ? "F" : i.kind === "quest" ? "Q" : "D"}${i.id}`;

/** "1 flow", "3 flows". */
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** "2 flows, 1 quest, 0 decisions": the map summary used on the page, in the dialog and in the chat. */
export const mapCounts = (s: { flows: number; quests: number; decisions: number }) =>
  `${count(s.flows, "flow")}, ${count(s.quests, "quest")}, ${count(s.decisions, "decision")}`;

/** Prefix of a brain's map flag in the quest log. */
export const MAP_FLAG_PREFIX = "Map flag:";
