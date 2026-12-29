"use client";
// Drives the Legion room: live mode reads the SSE stream, demo mode plays the script. Both go through
// the same reducer; the display lanes (queue.ts) then pace what's shown.
import { useCallback, useEffect, useRef, useState } from "react";
import { DEMO_ROSTER, DEMO_STEPS, demoInputs } from "@/src/presence/demo";
import { advance, enqueue, IDLE, newLane, type Lane, type Target } from "@/src/presence/queue";
import { EMPTY_PRESENCE, postsByAgent, reduce, reduceAll, type Post, type PresenceState } from "@/src/presence/reducer";
import type { PresenceEvent, Roster, World } from "@/src/presence/types";

export type Mode = "live" | "demo";
export type Conn = "connecting" | "live" | "trouble";

export const DEMO_STEP_MS = 4_000;
const LANE_TICK_MS = 120;

/** Live presence from /api/legion/stream. A reconnect gets a fresh snapshot, which replaces the state. */
export function useLivePresence(enabled: boolean) {
  const [state, setState] = useState<PresenceState>(EMPTY_PRESENCE);
  const [roster, setRoster] = useState<Roster>({});
  const [conn, setConn] = useState<Conn>("connecting");
  useEffect(() => {
    if (!enabled) return;
    setConn("connecting");
    const es = new EventSource("/api/legion/stream");
    const data = <T,>(e: Event) => JSON.parse((e as MessageEvent).data) as T;
    es.addEventListener("snapshot", (e) => {
      const snap = data<{ roster: Roster; world: World; events: PresenceEvent[] }>(e);
      setRoster(snap.roster);
      // World first (so log lines can name projects), then the events, then the world again (ends finished runs).
      const world = { kind: "world", world: snap.world } as const;
      setState(reduceAll([world, { kind: "events", events: snap.events }, world]));
      setConn("live");
    });
    es.addEventListener("events", (e) => setState((s) => reduce(s, { kind: "events", events: data<PresenceEvent[]>(e) })));
    es.addEventListener("world", (e) => setState((s) => reduce(s, { kind: "world", world: data<World>(e) })));
    es.addEventListener("trouble", () => setConn("trouble"));
    es.onerror = () => setConn("trouble"); // EventSource retries by itself
    return () => es.close();
  }, [enabled]);
  return { state, roster, conn };
}

/** Demo mode: the scripted story, step by step. Never touches the database or the runner. */
export function useDemo(enabled: boolean) {
  const [state, setState] = useState<PresenceState>(EMPTY_PRESENCE);
  const [step, setStep] = useState(-1); // last step played (-1 = none yet)
  const [playing, setPlaying] = useState(false);
  const stepRef = useRef(-1);

  const playNext = useCallback(() => {
    const i = stepRef.current + 1;
    if (i >= DEMO_STEPS.length) { setPlaying(false); return; }
    stepRef.current = i;
    setStep(i);
    setState((s) => reduceAll(demoInputs(i, Date.now()), s));
  }, []);
  const reset = useCallback(() => {
    stepRef.current = -1;
    setStep(-1);
    setState(EMPTY_PRESENCE);
    setPlaying(false);
  }, []);

  useEffect(() => {
    if (!enabled) { reset(); return; }
    if (stepRef.current !== -1) return; // dev mode runs effects twice: start the story once
    playNext(); // entering demo mode starts the story
    setPlaying(true);
  }, [enabled, playNext, reset]);

  useEffect(() => {
    if (!enabled || !playing) return;
    const t = setInterval(playNext, DEMO_STEP_MS);
    return () => clearInterval(t);
  }, [enabled, playing, playNext]);

  const toggle = () => {
    if (!playing && stepRef.current >= DEMO_STEPS.length - 1) { reset(); setTimeout(() => { playNext(); setPlaying(true); }, 0); return; }
    setPlaying((p) => !p);
  };
  const stepOnce = () => { setPlaying(false); playNext(); };
  return { state, roster: DEMO_ROSTER, step, total: DEMO_STEPS.length, playing, toggle, stepOnce, reset };
}

const toTarget = (p: Post | undefined): Target =>
  p ? { state: p.state, questId: p.questId, activity: p.activity, bubble: p.bubble, approvalId: p.approvalId } : { ...IDLE };

/** One display lane per agent (its main post; echoes are drawn straight from the state). `epoch` resets them. */
export function useLanes(state: PresenceState, agents: string[], epoch: string): Record<string, Lane> {
  const [lanes, setLanes] = useState<Record<string, Lane>>({});
  useEffect(() => { setLanes({}); }, [epoch]);
  const key = agents.join(",");
  useEffect(() => {
    const byAgent = postsByAgent(state);
    setLanes((prev) => {
      const next: Record<string, Lane> = {};
      for (const a of key ? key.split(",") : []) next[a] = enqueue(prev[a] ?? newLane(Date.now()), toTarget(byAgent.get(a)?.[0]));
      return next;
    });
  }, [state, key]);
  useEffect(() => {
    const t = setInterval(() => setLanes((prev) => {
      const now = Date.now();
      let changed = false;
      const next: Record<string, Lane> = {};
      for (const [a, l] of Object.entries(prev)) {
        next[a] = advance(l, now);
        if (next[a] !== l) changed = true;
      }
      return changed ? next : prev;
    }), LANE_TICK_MS);
    return () => clearInterval(t);
  }, []);
  return lanes;
}

/** A clock for things that depend on time (Warden "routing", time on task). */
export function useNow(ms = 500) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
