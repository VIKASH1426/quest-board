"use client";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import type { Approval } from "@/src/store/types";

// The approval ritual: pressing the wax seal approves; tearing the scroll denies.

function WaxSeal({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <defs>
        <radialGradient id="wax" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#d0505c" />
          <stop offset="55%" stopColor="#9e2632" />
          <stop offset="100%" stopColor="#5e121b" />
        </radialGradient>
      </defs>
      {/* Irregular wax blob */}
      <path d="M50 4 C62 6 70 2 78 10 C88 18 94 26 95 38 C97 50 99 60 92 70 C86 80 80 90 66 94 C56 97 46 99 35 94 C24 90 14 86 9 74 C4 64 2 52 5 41 C8 29 14 18 24 11 C32 5 40 3 50 4 Z" fill="url(#wax)" />
      <circle cx="50" cy="50" r="30" fill="none" stroke="#5e121b" strokeWidth="2.5" opacity="0.6" />
      {/* A quill-and-star mark pressed into the wax */}
      <path d="M50 30 L54.5 44 L69 44 L57.5 52.5 L62 66 L50 57.5 L38 66 L42.5 52.5 L31 44 L45.5 44 Z" fill="#7a1a24" stroke="#c4404c" strokeWidth="1" />
    </svg>
  );
}

type Phase = "idle" | "sealed" | "torn";

export function SealPanel({ approval, onDecided }: { approval: Approval; onDecided: () => void }) {
  const isPlan = approval.kind === "plan";
  const [plan, setPlan] = useState(approval.details);
  const [denying, setDenying] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function decide(approved: boolean) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/approvals/${approval.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        approved,
        reason: approved ? note || undefined : reason,
        editedPlan: approved && isPlan && plan !== approval.details ? plan : undefined,
      }),
    });
    setBusy(false);
    if (!res.ok) { setError((await res.json()).error ?? "The decision wasn't saved."); return; }
    setPhase(approved ? "sealed" : "torn");
    setTimeout(onDecided, 1400); // let the ritual play, then refresh
  }

  const body = (
    <>
      <h2 className="text-2xl text-ink">Awaiting your seal</h2>
      <p className="text-sm text-ink-soft">needs approval</p>

      {isPlan ? (
        <label className="mt-4 block">
          <span className="block font-medium">The brain's plan</span>
          <span className="block text-sm text-ink-soft">Edit it before sealing if you want changes; the brain follows your version.</span>
          <textarea
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            rows={Math.min(18, plan.split("\n").length + 2)}
            className="mt-2 w-full rounded border border-ink/25 bg-white/50 px-3 py-2 text-[0.95rem] leading-relaxed"
          />
        </label>
      ) : (
        <div className="mt-4">
          <p className="font-medium">The brain asks permission to run:</p>
          <code className="mt-2 block rounded bg-night px-3 py-2 font-mono text-sm text-parchment">{approval.allowed_tool_rule}</code>
          <p className="mt-3 whitespace-pre-wrap">{approval.details}</p>
          <p className="mt-2 text-sm text-ink-soft">Sealing allows exactly this command for this quest, nothing broader.</p>
        </div>
      )}

      {!denying ? (
        <div className="mt-5 flex flex-wrap items-end gap-4">
          <label className="min-w-56 flex-1">
            <span className="block text-sm text-ink-soft">Note for the brain (optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded border border-ink/25 bg-white/50 px-3 py-1.5" />
          </label>
          <button type="button" disabled={busy} onClick={() => decide(true)} className="inline-flex items-center gap-2 rounded-md bg-wax px-4 py-2 font-medium text-parchment shadow-[0_6px_16px_-6px_rgb(158_38_50/0.8)] hover:bg-[#b02c39] disabled:opacity-50">
            <WaxSeal className="h-6 w-6" />
            Seal and approve
          </button>
          <button type="button" disabled={busy} onClick={() => setDenying(true)} className="px-2 py-2 text-ink-soft underline-offset-2 hover:underline">
            Deny…
          </button>
        </div>
      ) : (
        <div className="mt-5">
          <label className="block">
            <span className="block font-medium">Why are you denying it?</span>
            <span className="block text-sm text-ink-soft">The brain reads this and picks another approach, or stops.</span>
            <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="mt-2 w-full rounded border border-ink/25 bg-white/50 px-3 py-2" />
          </label>
          <div className="mt-3 flex gap-3">
            <button type="button" disabled={busy || !reason.trim()} onClick={() => decide(false)} className="rounded-md bg-wax px-4 py-2 font-medium text-parchment hover:brightness-110 disabled:opacity-40">
              Tear up the {isPlan ? "plan" : "request"}
            </button>
            <button type="button" onClick={() => setDenying(false)} className="px-2 py-2 text-ink-soft hover:underline">Back</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded bg-wax/10 px-3 py-2 text-sm text-wax">{error}</p>}
    </>
  );

  return (
    <section aria-label="Awaiting your seal" className="relative mt-8">
      <AnimatePresence>
        {phase !== "torn" && (
          <motion.div key="whole" className="parchment rounded-lg px-5 py-5" exit={{ opacity: 0 }}>
            {body}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tear: the scroll splits into two halves that fall apart. */}
      {phase === "torn" && (
        <div className="relative" role="status">
          <span className="sr-only">Denied. The brain will be told your reason.</span>
          {(["left", "right"] as const).map((side) => (
            <motion.div
              key={side}
              aria-hidden
              className="parchment absolute inset-x-0 top-0 rounded-lg px-5 py-5"
              style={{ clipPath: side === "left" ? "polygon(0 0, 52% 0, 47% 18%, 53% 36%, 46% 55%, 52% 74%, 48% 100%, 0 100%)" : "polygon(52% 0, 100% 0, 100% 100%, 48% 100%, 52% 74%, 46% 55%, 53% 36%, 47% 18%)" }}
              initial={{ x: 0, rotate: 0, opacity: 1 }}
              animate={{ x: side === "left" ? -60 : 60, y: 40, rotate: side === "left" ? -8 : 8, opacity: 0 }}
              transition={{ duration: 1.1, ease: "easeIn" }}
            >
              <div className="pointer-events-none">{body}</div>
            </motion.div>
          ))}
          <p className="pt-4 text-dim">Torn. The brain will hear your reason.</p>
        </div>
      )}

      {/* Seal: the stamp presses down with a few candle sparks. */}
      <AnimatePresence>
        {phase === "sealed" && (
          <motion.div className="pointer-events-none absolute inset-0 grid place-items-center" exit={{ opacity: 0 }} role="status">
            <span className="sr-only">Sealed. The runner will continue the quest.</span>
            <motion.div initial={{ scale: 2.6, rotate: -25, opacity: 0 }} animate={{ scale: 1, rotate: -8, opacity: 1 }} transition={{ type: "spring", stiffness: 420, damping: 18 }} className="relative drop-shadow-[0_8px_16px_rgba(0,0,0,0.5)]">
              <WaxSeal className="h-36 w-36" />
              {Array.from({ length: 6 }, (_, i) => (
                <motion.span
                  key={i}
                  className="absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full bg-candle"
                  initial={{ x: 0, y: 0, opacity: 0 }}
                  animate={{ x: Math.cos((i / 6) * Math.PI * 2) * 100, y: Math.sin((i / 6) * Math.PI * 2) * 100, opacity: [0, 1, 0] }}
                  transition={{ delay: 0.15, duration: 0.8, ease: "easeOut" }}
                />
              ))}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
