// The default skin: original silhouettes drawn in code (no image files). Swift hooded, broad helmed
// knight, robed warden; each with glowing eyes and an aura-coloured outline. 56×72 viewBox.
import type { Silhouette } from "@/src/presence/soldiers";

const PATHS: Record<Silhouette, string> = {
  swift: "M28 4 Q40 18 38 30 L48 70 L8 70 L18 30 Q16 18 28 4 Z",
  knight: "M14 26 Q14 8 28 6 Q42 8 42 26 L50 34 L46 70 L10 70 L6 34 Z",
  warden: "M28 3 Q43 7 43 24 Q43 30 40 33 L52 70 L4 70 L16 33 Q13 30 13 24 Q13 7 28 3 Z",
};

export function SilhouetteSvg({ silhouette, aura, eye = "#ffb347", dim = false }: {
  silhouette: Silhouette; aura: string; eye?: string; dim?: boolean;
}) {
  const eyeColor = dim ? "#ff7a33" : eye;
  return (
    <svg viewBox="0 0 56 72" width="56" height="72" aria-hidden focusable="false">
      <path d={PATHS[silhouette]} fill="#0a090c" stroke={aura} strokeWidth="1.5" />
      {silhouette === "knight" && <rect x="18" y="20" width="20" height="5" rx="2" fill="#000" />}
      {silhouette === "warden" && <path d="M19 15 Q28 9 37 15 L35 28 Q28 31 21 28 Z" fill="#000" />}
      {silhouette === "swift" && <path d="M22 17 Q28 12 34 17 L33 27 Q28 29 23 27 Z" fill="#000" opacity="0.7" />}
      <g className="soldier-eyes">
        <circle cx="23" cy="23" r="2.6" fill={eyeColor} />
        <circle cx="33" cy="23" r="2.6" fill={eyeColor} />
      </g>
    </svg>
  );
}

/** The wax-seal icon shown above a kneeling soldier and on the Throne. */
export function SealIcon({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden focusable="false">
      <circle cx="12" cy="12" r="10" fill="#9b2b2b" stroke="#ffb36b" strokeWidth="1.2" />
      <path d="M12 6 L13.6 10.4 L18 10.6 L14.5 13.3 L15.7 17.6 L12 15.1 L8.3 17.6 L9.5 13.3 L6 10.6 L10.4 10.4 Z" fill="#ffcf9a" />
    </svg>
  );
}

export const ACTIVITY_GLYPH: Record<string, string> = { edit: "✎", run: "›", test: "✓", read: "◎", tool: "◆", blocked: "⊘" };
