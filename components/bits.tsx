// Small shared pieces: difficulty medal, party avatar, themed label.
import type { Difficulty } from "@/src/store/types";
import { CLASSES, MEDALS, PARTY, classOf } from "./theme";

export function Medal({ difficulty, onParchment = false }: { difficulty: Difficulty | null; onParchment?: boolean }) {
  if (!difficulty) {
    return <span className={`text-sm ${onParchment ? "text-ink-soft" : "text-dim"}`}>Unranked</span>;
  }
  const m = MEDALS[difficulty];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm" title={`${m.name} quest: ${m.meaning}`}>
      <span
        aria-hidden
        className="grid h-5 w-5 place-items-center rounded-full text-[0.7rem] leading-none"
        style={{ background: m.color, color: "#2a2015", boxShadow: "inset 0 -2px 0 rgb(0 0 0 / 0.25)" }}
      >
        {m.glyph}
      </span>
      <span className={onParchment ? "text-ink" : "text-mist"}>{m.name}</span>
    </span>
  );
}

/** Class glyphs: Scout = arrow, Knight = shield, Archmage = star. Shape tells the class even without colour. */
function ClassGlyph({ cls }: { cls: keyof typeof CLASSES }) {
  if (cls === "scout") return <path d="M5 19 L19 5 M13 5 H19 V11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />;
  if (cls === "knight") return <path d="M12 3 L19 6 V11 C19 15.5 16 19 12 21 C8 19 5 15.5 5 11 V6 Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />;
  return <path d="M12 3 L14.6 9.2 L21 9.6 L16 13.8 L17.6 20.2 L12 16.7 L6.4 20.2 L8 13.8 L3 9.6 L9.4 9.2 Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />;
}

export function Avatar({ agent, size = 40, active = false }: { agent: string; size?: number; active?: boolean }) {
  const cls = classOf(agent) ?? "knight";
  const c = CLASSES[cls];
  const member = PARTY.find((p) => p.id === agent);
  return (
    <span
      className={`inline-grid shrink-0 place-items-center rounded-full bg-hall ${active ? "glow" : ""}`}
      style={{ width: size, height: size, color: c.color, ["--class" as string]: c.color, border: `1.5px solid ${active ? c.color : "rgb(201 205 224 / 0.18)"}` }}
      title={`${member?.title ?? agent}: ${c.name} (${c.model})`}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} style={{ opacity: active ? 1 : 0.6 }}>
        <ClassGlyph cls={cls} />
      </svg>
    </span>
  );
}

/** A themed name with its real meaning underneath, in small text. */
export function Themed({ name, meaning, className = "" }: { name: string; meaning: string; className?: string }) {
  return (
    <span className={`flex flex-col leading-tight ${className}`}>
      <span className="font-display">{name}</span>
      <span className="font-sans text-xs text-dim">{meaning}</span>
    </span>
  );
}
