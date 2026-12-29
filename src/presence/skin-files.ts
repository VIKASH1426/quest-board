// Server side of skins: lists and validates skin folders under public/skins/ (and nowhere else).
// Read-only. A skin id must match SKIN_ID, and image names were already checked to be plain file
// names, so every path stays inside public/skins/<id>/.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { extOf, imageSize, parseManifest, SKIN_ID, svgProblems, type Problem, type SkinManifest } from "./skins";

export const skinsRoot = () => path.join(ROOT, "public", "skins");
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export interface SkinReport {
  id: string;
  /** The manifest minus any image that is missing or unsafe; null when skin.json can't be used at all. */
  manifest: SkinManifest | null;
  problems: Problem[];
  ok: boolean; // no errors (warnings are fine)
}

/** Skin folders that have a skin.json. */
export function listSkins(root = skinsRoot()): { id: string; name: string }[] {
  if (!existsSync(/*turbopackIgnore: true*/ root)) return [];
  const out: { id: string; name: string }[] = [];
  for (const id of readdirSync(/*turbopackIgnore: true*/ root).sort()) {
    const file = path.join(root, id, "skin.json");
    if (!SKIN_ID.test(id) || !existsSync(/*turbopackIgnore: true*/ file)) continue;
    let name = id;
    try { name = String(JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, "utf8")).name || id).slice(0, 60); } catch { /* broken: the report says why */ }
    out.push({ id, name });
  }
  return out;
}

/** "Validate skin": the manifest plus every image it names, in plain language. */
export function validateSkin(id: string, root = skinsRoot()): SkinReport {
  if (!SKIN_ID.test(id)) return { id, manifest: null, ok: false, problems: [{ level: "error", message: "A skin id may only use lowercase letters, digits and dashes." }] };
  const dir = path.join(root, id);
  const file = path.join(dir, "skin.json");
  if (!existsSync(/*turbopackIgnore: true*/ file)) return { id, manifest: null, ok: false, problems: [{ level: "error", message: `There's no public/skins/${id}/skin.json.` }] };
  const { manifest, problems } = parseManifest(readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
  if (!manifest) return { id, manifest: null, ok: false, problems };

  for (const [agent, a] of Object.entries(manifest.agents)) {
    for (const [state, img] of Object.entries(a.images)) {
      const where = `Agent "${agent}", state "${state}" (${img})`;
      const full = path.join(dir, img!);
      const drop = (message: string) => { problems.push({ level: "error", message: `${where}: ${message}` }); delete a.images[state as keyof typeof a.images]; };
      if (!existsSync(/*turbopackIgnore: true*/ full)) { drop("the file is missing."); continue; }
      if (statSync(/*turbopackIgnore: true*/ full).size > MAX_IMAGE_BYTES) { drop("the file is over 2 MB."); continue; }
      const bytes = new Uint8Array(readFileSync(/*turbopackIgnore: true*/ full));
      const ext = extOf(img!);
      if (ext === "svg") {
        const bad = svgProblems(new TextDecoder().decode(bytes));
        if (bad.length) { drop(`unsafe SVG: it ${bad.join("; ")}.`); continue; }
      }
      const size = imageSize(bytes, ext);
      if (!size) problems.push({ level: "warning", message: `${where}: couldn't read its size (is it really a .${ext} file?).` });
      else if (size.width !== manifest.size.width || size.height !== manifest.size.height) {
        problems.push({ level: "warning", message: `${where}: it's ${size.width}×${size.height}, but the skin's size is ${manifest.size.width}×${manifest.size.height}. It will be drawn at the skin's size.` });
      }
    }
  }
  return { id, manifest, problems, ok: !problems.some((p) => p.level === "error") };
}
