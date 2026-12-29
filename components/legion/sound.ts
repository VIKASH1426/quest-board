"use client";
// Optional, subtle sound for the Legion room (off by default): a low swell when a soldier rises, a soft
// falling note when one returns, a two-note chime when an approval is needed. Synthesised with the Web
// Audio API, so there are no sound files. Only plays after Vikash turns it on (a click), as browsers require.
import { useEffect, useRef } from "react";
import type { Lane } from "@/src/presence/queue";

export type Cue = "rise" | "return" | "seal";

let ctx: AudioContext | null = null;
/** Call from the toggle's click: browsers only allow audio that a user gesture started. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch { /* no Web Audio: stay silent */ }
}

function tone(freq: number, to: number, start: number, dur: number, gain = 0.05) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(freq, ctx.currentTime + start);
  o.frequency.exponentialRampToValueAtTime(to, ctx.currentTime + start + dur);
  g.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + start + 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start);
  o.stop(ctx.currentTime + start + dur + 0.05);
}

export function play(cue: Cue) {
  if (!ctx || ctx.state !== "running") return;
  if (cue === "rise") tone(110, 220, 0, 0.6);
  if (cue === "return") tone(330, 165, 0, 0.5, 0.035);
  if (cue === "seal") { tone(660, 660, 0, 0.25, 0.04); tone(880, 880, 0.18, 0.35, 0.04); }
}

/** Plays cues when lanes start rising/returning or the number of pending approvals goes up. At most one cue of each kind per 400 ms. */
export function useLegionSounds(enabled: boolean, lanes: Record<string, Lane>, pending: number) {
  const prev = useRef<Record<string, string>>({});
  const prevPending = useRef(pending);
  const last = useRef<Record<Cue, number>>({ rise: 0, return: 0, seal: 0 });
  useEffect(() => {
    const cues = new Set<Cue>();
    for (const [agent, l] of Object.entries(lanes)) {
      const was = prev.current[agent];
      if (was && was !== l.shown.state) {
        if (l.shown.state === "rising") cues.add("rise");
        if (l.shown.state === "returning") cues.add("return");
      }
      prev.current[agent] = l.shown.state;
    }
    if (pending > prevPending.current) cues.add("seal");
    prevPending.current = pending;
    if (!enabled) return;
    const now = Date.now();
    for (const c of cues) if (now - last.current[c] > 400) { last.current[c] = now; play(c); }
  }, [enabled, lanes, pending]);
}
