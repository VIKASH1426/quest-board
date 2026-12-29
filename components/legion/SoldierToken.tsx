"use client";
import { motion } from "motion/react";
import { useMemo, useRef } from "react";
import type { Soldier } from "@/src/presence/soldiers";
import type { Activity, SoldierState } from "@/src/presence/types";
import { arc, SOLDIER, type Point } from "./geometry";
import { ACTIVITY_GLYPH, SealIcon, SilhouetteSvg } from "./Silhouettes";

export interface SoldierArt { src: string; pixelated: boolean; width: number; height: number }

export interface TokenProps {
  soldier: Soldier;
  state: SoldierState;
  pos: Point;
  activity: Activity | null;
  bubble: string | null;
  waitingSeal: boolean;
  echo?: number; // ×2, ×3 for the same agent on another quest
  label: string; // full accessible label
  art: SoldierArt | null; // a skin image, or null for the built-in silhouette
  reduced: boolean;
  onSelect: () => void;
  onSeal?: () => void;
  onHover?: (on: boolean) => void;
}

const HALF = { x: SOLDIER.w / 2, y: SOLDIER.h / 2 };

/** The body: pose for the state, glow, and the skin image or built-in silhouette. Also used by the Skins preview. */
export function SoldierFigure({ soldier, state, art, echo = false }: { soldier: Soldier; state: SoldierState; art: SoldierArt | null; echo?: boolean }) {
  return (
    <div className="soldier-pose relative h-full w-full" data-state={state} data-echo={echo ? "true" : undefined}
      style={{ ["--aura" as string]: soldier.aura }}>
      <div className="soldier-glow" />
      <div className="soldier-move relative h-full w-full">
        {art ? (
          // Skin images always go through <img>: the browser runs no scripts and loads nothing external from an
          // SVG shown this way. Drawn at the skin's size, standing on the same spot as the built-in figure.
          <img src={art.src} alt="" width={art.width} height={art.height} draggable={false}
            className="absolute bottom-0 left-1/2 max-w-none -translate-x-1/2"
            style={{ width: art.width, height: art.height, objectFit: "contain", imageRendering: art.pixelated ? "pixelated" : undefined }} />
        ) : (
          <SilhouetteSvg silhouette={soldier.silhouette} aura={soldier.aura} dim={state === "idle"} />
        )}
      </div>
    </div>
  );
}

/** Where it came from → where it's going, remembered across renders (safe under dev double-render). */
function useTravel(pos: Point) {
  const last = useRef(pos);
  const from = useRef(pos);
  if (last.current.x !== pos.x || last.current.y !== pos.y) {
    from.current = last.current;
    last.current = pos;
  }
  return from.current;
}

export function SoldierToken(p: TokenProps) {
  const from = useTravel(p.pos);
  const { animate, transition } = useMemo(() => {
    const at = { x: p.pos.x - HALF.x, y: p.pos.y - HALF.y };
    const moved = from.x !== p.pos.x || from.y !== p.pos.y;
    if (!moved) return { animate: { ...at, opacity: 1 }, transition: { duration: 0 } };
    if (p.reduced) {
      // Reduced motion: no travel, a short fade at the new spot.
      return { animate: { ...at, opacity: [0, 1] }, transition: { x: { duration: 0 }, y: { duration: 0 }, opacity: { duration: 0.35 } } };
    }
    const path = arc(from, p.pos);
    const duration = p.state === "marching" ? 1.7 : 1.1;
    return {
      animate: { x: path.x.map((v) => v - HALF.x), y: path.y.map((v) => v - HALF.y), opacity: 1 },
      transition: { duration, ease: "easeInOut" as const, times: [0, 0.5, 1] },
    };
  }, [p.pos.x, p.pos.y, p.reduced]); // only a new destination starts a new journey

  const bubbleText = p.state === "working" ? p.activity?.text
    : p.state === "rising" ? "rising"
    : p.state === "returning" || p.state === "fallen" ? p.bubble
    : p.state === "waiting" ? p.bubble
    : null;
  const glyph = p.state === "working" && p.activity ? ACTIVITY_GLYPH[p.activity.icon] : null;
  const idle = p.state === "idle";

  return (
    <motion.div
      className="absolute left-0 top-0"
      style={{ width: SOLDIER.w, height: SOLDIER.h, zIndex: idle ? 1 : 5 }}
      initial={false}
      animate={animate}
      transition={transition}
    >
      <button
        type="button"
        aria-label={p.label}
        onClick={p.onSelect}
        onMouseEnter={() => p.onHover?.(true)}
        onMouseLeave={() => p.onHover?.(false)}
        onFocus={() => p.onHover?.(true)}
        onBlur={() => p.onHover?.(false)}
        className="relative block h-full w-full rounded-lg"
      >
        <SoldierFigure soldier={p.soldier} state={p.state} art={p.art} echo={!!p.echo} />
      </button>

      {bubbleText && (
        <span className="legion-bubble pointer-events-none absolute bottom-[80px] left-1/2 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold"
          style={{ background: "#1c1412", border: `1px solid ${p.state === "fallen" ? "#e0453a" : p.soldier.aura}`, color: "#f1e4d4" }}>
          {glyph && <span aria-hidden className="mr-1">{glyph}</span>}{bubbleText}
        </span>
      )}

      {p.waitingSeal && (
        <button type="button" onClick={p.onSeal} aria-label={`Open the seal for ${p.soldier.name}'s quest`}
          className="legion-seal absolute -top-7 left-1/2 -translate-x-1/2 rounded-full">
          <SealIcon size={26} />
        </button>
      )}

      <span aria-hidden className="pointer-events-none absolute left-1/2 top-[76px] w-[66px] -translate-x-1/2 text-center text-[12px] font-semibold leading-tight"
        style={{ color: "#d8c9b8", opacity: idle ? 0.75 : 1 }}>
        <span className="block truncate">{p.soldier.name}{p.echo ? ` ×${p.echo}` : ""}</span>
        <span className="block truncate font-normal" style={{ color: "#8e8079" }}>{p.soldier.agent}</span>
      </span>
    </motion.div>
  );
}
