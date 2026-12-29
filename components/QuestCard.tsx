"use client";
import { motion } from "motion/react";
import Link from "next/link";
import type { Quest, Status } from "@/src/store/types";
import { MANUAL_MOVES } from "@/src/store/transitions";
import { Avatar, Medal } from "./bits";
import { MOVE_LABEL, PARTY } from "./theme";

// Deterministic tiny tilt per quest (-1.2° .. 1.2°) so the board looks hand-pinned but never jumps around.
const tilt = (id: number) => `${(((id * 37) % 7) - 3) * 0.4}deg`;

const QUEUED_STATUSES: Status[] = ["notice_board", "war_room", "ready"];

export function QuestCard({ quest, onMove, celebrating, subQuests, isNext, onPriority }: {
  quest: Quest & { lost?: boolean; spent?: number; budget?: number }; onMove: (id: number, to: Status) => void; celebrating: boolean;
  /** The quest the runner will take next (17.1). */
  isNext?: boolean;
  onPriority?: (id: number, priority: number) => void;
  /** Sub-quest progress (16.4), when this quest has any. */
  subQuests?: { done: number; total: number };
}) {
  // "Accept into the Trial" lives on the quest page: only there do we know no request is pending.
  const moves = MANUAL_MOVES[quest.status].filter((to) => !(quest.status === "awaiting_seal" && to === "trial"));
  const agent = PARTY.find((p) => p.id === quest.assigned_agent);
  const queued = QUEUED_STATUSES.includes(quest.status) && !!onPriority;
  return (
    <motion.li
      layoutId={`quest-${quest.id}`}
      layout
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
      className="note relative list-none"
      style={{ ["--tilt" as string]: tilt(quest.id) }}
    >
      <article className={`parchment relative rounded-md px-3.5 pb-3 pt-4 ${quest.lost ? "lost" : ""}`}>
        <span aria-hidden className="tack absolute left-1/2 top-1 h-3 w-3 -translate-x-1/2 rounded-full" />
        <h3 className="font-sans text-[1.05rem] font-medium leading-snug tracking-normal text-ink">
          <Link href={`/quests/${quest.id}`} className="outline-offset-2 hover:underline">
            {quest.title}
          </Link>
        </h3>
        {quest.lost && (
          <p className="mt-1 text-sm font-medium text-wax">
            Lost in the dungeon <span className="font-normal text-ink-soft">(no activity, check the quest log)</span>
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
          <span>#{quest.id}</span>
          <Medal difficulty={quest.difficulty} onParchment />
          {isNext && <span className="rounded bg-candle/30 px-1.5 font-medium text-ink">Next up</span>}
          {queued ? (
            <label className="inline-flex items-center gap-1">
              <span className={quest.priority <= 2 ? "font-medium text-wax" : ""}>Priority</span>
              <select
                value={quest.priority}
                onChange={(e) => onPriority?.(quest.id, Number(e.target.value))}
                className="rounded border border-ink/25 bg-white/40 px-1 py-0 text-sm text-ink"
                aria-label={`Priority of quest #${quest.id} (1 runs first)`}
              >
                {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
          ) : quest.priority <= 2 && <span className="font-medium text-wax">Priority {quest.priority}</span>}
          {agent && (
            <span className="inline-flex items-center gap-1.5">
              <Avatar agent={agent.id} size={20} />
              {agent.title}
            </span>
          )}
          {quest.status === "trial" && quest.report && <span className="font-medium text-ink">Trial complete</span>}
          {quest.parent_id && <Link href={`/quests/${quest.parent_id}`} className="underline">Part of #{quest.parent_id}</Link>}
          {subQuests && <span>Sub-quests: {subQuests.done} of {subQuests.total} done</span>}
          {!!quest.spent && quest.budget != null && (
            <span className={quest.spent >= quest.budget ? "font-medium text-wax" : ""} title="Estimated cost so far, of this quest's budget">
              est. ${quest.spent.toFixed(2)} of ${quest.budget.toFixed(2)}
            </span>
          )}
        </div>
        {quest.status === "awaiting_seal" && (
          <Link href={`/quests/${quest.id}`} className="mt-3 inline-block rounded bg-wax px-2.5 py-1 text-sm text-parchment hover:bg-[#b02c39]">
            Review and seal
          </Link>
        )}
        {moves.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {moves.map((to) => (
              <button
                key={to}
                type="button"
                onClick={() => {
                  // Abandon deletes the quest's branch and worktree (step 14.4), so ask first when there is one.
                  if (to === "fallen" && quest.branch &&
                    !window.confirm(`Abandon quest #${quest.id}? This deletes branch ${quest.branch} and its worktree, including any work on it.`)) return;
                  onMove(quest.id, to);
                }}
                className={`rounded px-2.5 py-1 text-sm transition-colors ${
                  to === "fallen"
                    ? "text-ink-soft underline-offset-2 hover:underline"
                    : "border border-candle/40 text-ink hover:bg-candle/15"
                }`}
              >
                {MOVE_LABEL[to] ?? to}
              </button>
            ))}
          </div>
        )}
        {celebrating && <Celebration />}
      </article>
    </motion.li>
  );
}

/** Candle sparks when a quest is completed. Skipped automatically under reduced motion. */
function Celebration() {
  return (
    <span className="pointer-events-none absolute inset-0" role="status">
      <span className="sr-only">Quest completed.</span>
      {Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2;
        return (
          <motion.span
            key={i}
            aria-hidden
            className="absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full bg-candle"
            initial={{ x: 0, y: 0, opacity: 0 }}
            animate={{ x: Math.cos(a) * 90, y: Math.sin(a) * 60, opacity: [0, 1, 0] }}
            transition={{ duration: 0.9, ease: "easeOut" }}
          />
        );
      })}
    </span>
  );
}
