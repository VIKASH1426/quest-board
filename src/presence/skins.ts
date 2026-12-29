// Skins: swappable soldier art. A skin is public/skins/<id>/skin.json plus images beside it (docs/skins.md).
// This file is the browser-safe part: manifest parsing, SVG safety checks, image-size reading, fallbacks.
// Safety has two layers: images are ALWAYS shown with <img> (no scripts, no external loads), and
// "Validate skin" also rejects unsafe SVGs.
import { SOLDIER_STATES, type SoldierState } from "./types";

export const SKIN_ID = /^[a-z0-9-]+$/;
export const IMAGE_EXTS = ["png", "webp", "gif", "svg"] as const;
export type ImageExt = (typeof IMAGE_EXTS)[number];

export interface SkinAgent { displayName?: string; images: Partial<Record<SoldierState, string>> }
export interface SkinManifest {
  name: string;
  size: { width: number; height: number };
  pixelated: boolean;
  agents: Record<string, SkinAgent>;
}
export interface Problem { level: "error" | "warning"; message: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const extOf = (file: string): string => /\.([a-z0-9]+)$/i.exec(file)?.[1].toLowerCase() ?? "";

/** An image name must be a plain file name in the skin folder: no slashes, no "..", a known format. */
export function imageNameProblem(name: unknown): string | null {
  if (typeof name !== "string" || !name.trim()) return "isn't a file name";
  if (/[\\/]/.test(name) || name.includes("..")) return `"${name}" must be a plain file name in the skin folder (no /, \\ or ..)`;
  if (!(IMAGE_EXTS as readonly string[]).includes(extOf(name))) return `"${name}" isn't a supported format (use .png, .webp, .gif or .svg)`;
  return null;
}

/**
 * Read skin.json. Problems are plain language. A manifest with errors in single entries still loads,
 * minus those entries; only unreadable JSON or a missing name/size/agents block gives `manifest: null`.
 */
export function parseManifest(text: string): { manifest: SkinManifest | null; problems: Problem[] } {
  const problems: Problem[] = [];
  const err = (message: string) => problems.push({ level: "error", message });
  const warn = (message: string) => problems.push({ level: "warning", message });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    err(`skin.json isn't valid JSON: ${(e as Error).message}`);
    return { manifest: null, problems };
  }
  if (!isObj(raw)) { err("skin.json must be one JSON object ({ … })."); return { manifest: null, problems }; }
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : null;
  if (!name) err('skin.json needs a "name", e.g. "name": "My skin".');
  const size = isObj(raw.size) ? raw.size : null;
  const w = Number(size?.width), h = Number(size?.height);
  const sizeOk = Number.isFinite(w) && Number.isFinite(h) && w >= 8 && h >= 8 && w <= 512 && h <= 512;
  if (!sizeOk) err('skin.json needs a "size" with a width and height in pixels (8-512), e.g. "size": { "width": 56, "height": 72 }.');
  if (!isObj(raw.agents)) err('skin.json needs an "agents" block: one entry per agent, e.g. "quick-fixer": { "images": { "idle": "flicker-idle.png" } }.');
  if (problems.length) return { manifest: null, problems };

  const agents: Record<string, SkinAgent> = {};
  for (const [agent, def] of Object.entries(raw.agents as Record<string, unknown>)) {
    if (!/^[a-z0-9-]+$/.test(agent)) { err(`Agent "${agent}" isn't a valid agent name (lowercase letters, digits and dashes).`); continue; }
    if (!isObj(def) || !isObj(def.images)) { err(`Agent "${agent}" needs an "images" block.`); continue; }
    const images: SkinAgent["images"] = {};
    for (const [state, file] of Object.entries(def.images)) {
      if (!(SOLDIER_STATES as readonly string[]).includes(state)) { warn(`Agent "${agent}": "${state}" isn't a known state, so it's ignored. Known states: ${SOLDIER_STATES.join(", ")}.`); continue; }
      const p = imageNameProblem(file);
      if (p) { err(`Agent "${agent}", state "${state}": ${p}.`); continue; }
      images[state as SoldierState] = file as string;
    }
    if (!images.idle) warn(`Agent "${agent}" has no "idle" image. States without an image fall back to idle, then to the built-in silhouette.`);
    const displayName = typeof def.displayName === "string" && def.displayName.trim() ? def.displayName.trim().slice(0, 24) : undefined;
    agents[agent] = { displayName, images };
  }
  return { manifest: { name: name!, size: { width: w, height: h }, pixelated: raw.pixelated === true, agents }, problems };
}

/** Unsafe SVG content (checked even though <img> already blocks scripts: belt and braces). */
export function svgProblems(svg: string): string[] {
  const out: string[] = [];
  if (/<script[\s>/]/i.test(svg)) out.push("contains a <script>");
  if (/<foreignObject[\s>/]/i.test(svg)) out.push("contains a <foreignObject>");
  if (/\son[a-z]+\s*=/i.test(svg)) out.push("has an event handler attribute (on…=)");
  if (/javascript:/i.test(svg)) out.push("contains a javascript: URL");
  for (const m of svg.matchAll(/\b(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)) {
    if (!m[1].startsWith("#")) { out.push(`links to "${m[1].slice(0, 60)}" (only #fragments inside the same file are allowed)`); break; }
  }
  for (const m of svg.matchAll(/url\(\s*["']?([^"')]*)/gi)) {
    if (!m[1].trim().startsWith("#")) { out.push(`uses url(${m[1].slice(0, 60)}) (only url(#…) inside the same file is allowed)`); break; }
  }
  return out;
}

/** Width and height from an image's bytes (PNG, GIF, WebP header; SVG width/height or viewBox). null = unknown. */
export function imageSize(bytes: Uint8Array, ext: string): { width: number; height: number } | null {
  const u32be = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  const u16le = (o: number) => bytes[o] | (bytes[o + 1] << 8);
  const u24le = (o: number) => bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
  const ascii = (o: number, n: number) => String.fromCharCode(...bytes.slice(o, o + n));
  if (ext === "png" && bytes.length >= 24 && ascii(1, 3) === "PNG") return { width: u32be(16), height: u32be(20) };
  if (ext === "gif" && bytes.length >= 10 && ascii(0, 3) === "GIF") return { width: u16le(6), height: u16le(8) };
  if (ext === "webp" && bytes.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X") return { width: u24le(24) + 1, height: u24le(27) + 1 };
    if (kind === "VP8 ") return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (kind === "VP8L") {
      const b = bytes.slice(21, 25);
      return { width: 1 + (((b[1] & 0x3f) << 8) | b[0]), height: 1 + (((b[3] & 0xf) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)) };
    }
  }
  if (ext === "svg") {
    const text = new TextDecoder().decode(bytes.slice(0, 4096));
    const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
    const num = (attr: string) => { const m = new RegExp(`\\s${attr}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, "i").exec(tag); return m ? Number(m[1]) : null; };
    const w = num("width"), h = num("height");
    if (w && h) return { width: w, height: h };
    const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
    if (vb) return { width: Number(vb[1]), height: Number(vb[2]) };
  }
  return null;
}

/** The image for an agent in a state: that state's, else its idle image, else null (= the built-in silhouette). */
export function resolveImage(m: SkinManifest | null, agent: string, state: SoldierState): string | null {
  const a = m?.agents[agent];
  if (!a) return null;
  return a.images[state] ?? a.images.idle ?? null;
}

/** Display names a skin gives its soldiers (a name Vikash sets in the Skins panel still wins). */
export const skinNames = (m: SkinManifest | null): Record<string, string> =>
  Object.fromEntries(Object.entries(m?.agents ?? {}).filter(([, a]) => a.displayName).map(([k, a]) => [k, a.displayName!]));
