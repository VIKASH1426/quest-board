import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listSkins, validateSkin } from "../src/presence/skin-files";
import { imageSize, parseManifest, resolveImage, skinNames, svgProblems } from "../src/presence/skins";
import { SOLDIER_STATES } from "../src/presence/types";

const GOOD = {
  name: "Test", size: { width: 56, height: 72 }, pixelated: true,
  agents: { "quick-fixer": { displayName: "Spark", images: { idle: "a.png", working: "b.png" } } },
};
const svg = (body = "", attrs = 'width="56" height="72"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

/** Minimal valid headers for size reading. */
function png(w: number, h: number) {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}
function gif(w: number, h: number) {
  const b = new Uint8Array(13);
  b.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  new DataView(b.buffer).setUint16(6, w, true);
  new DataView(b.buffer).setUint16(8, h, true);
  return b;
}
function webpX(w: number, h: number) {
  const b = new Uint8Array(30);
  b.set([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8X")]);
  const put24 = (o: number, v: number) => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; b[o + 2] = (v >> 16) & 255; };
  put24(24, w - 1);
  put24(27, h - 1);
  return b;
}

function skinDir(files: Record<string, string | Uint8Array>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "skins-"));
  mkdirSync(path.join(root, "test-skin"));
  for (const [f, c] of Object.entries(files)) writeFileSync(path.join(root, "test-skin", f), c);
  return root;
}

describe("skin manifest", () => {
  it("reads a good manifest", () => {
    const { manifest, problems } = parseManifest(JSON.stringify(GOOD));
    expect(problems).toEqual([]);
    expect(manifest).toMatchObject({ name: "Test", pixelated: true, size: { width: 56, height: 72 } });
    expect(skinNames(manifest)).toEqual({ "quick-fixer": "Spark" });
  });

  it("a broken manifest gives a clear error, not a crash", () => {
    const r = parseManifest("{ name: oops");
    expect(r.manifest).toBeNull();
    expect(r.problems[0].message).toMatch(/isn't valid JSON/);
    const r2 = parseManifest(JSON.stringify({ name: "x" }));
    expect(r2.manifest).toBeNull();
    expect(r2.problems.map((p) => p.message).join(" ")).toMatch(/size.*agents/s);
  });

  it("reports unknown states and unsafe or unsupported image names, keeping the rest", () => {
    const { manifest, problems } = parseManifest(JSON.stringify({
      ...GOOD, agents: { "quick-fixer": { images: { idle: "a.png", dancing: "d.png", working: "../../evil.png", waiting: "x.bmp" } } },
    }));
    const text = problems.map((p) => `${p.level}: ${p.message}`).join("\n");
    expect(text).toMatch(/warning: .*"dancing" isn't a known state/);
    expect(text).toMatch(/error: .*must be a plain file name/);
    expect(text).toMatch(/error: .*isn't a supported format/);
    expect(manifest!.agents["quick-fixer"].images).toEqual({ idle: "a.png" });
  });
});

describe("SVG safety", () => {
  it("rejects scripts, foreignObject, handlers, javascript: and outside links", () => {
    expect(svgProblems(svg("<script>alert(1)</script>"))).toEqual(["contains a <script>"]);
    expect(svgProblems(svg("<foreignObject></foreignObject>"))).toEqual(["contains a <foreignObject>"]);
    expect(svgProblems(svg('<rect onload="x()"/>'))[0]).toMatch(/event handler/);
    expect(svgProblems(svg('<a href="javascript:x()"/>')).join()).toMatch(/javascript:/);
    expect(svgProblems(svg('<image href="https://example.com/x.png"/>'))[0]).toMatch(/only #fragments/);
    expect(svgProblems(svg('<image xlink:href="other.svg"/>'))[0]).toMatch(/only #fragments/);
    expect(svgProblems(svg('<rect style="fill:url(https://x/y)"/>'))[0]).toMatch(/url\(/);
  });

  it("allows same-file #fragments", () => {
    expect(svgProblems(svg('<defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/>'))).toEqual([]);
  });
});

describe("image sizes", () => {
  it("reads PNG, GIF, WebP and SVG sizes", () => {
    expect(imageSize(png(56, 72), "png")).toEqual({ width: 56, height: 72 });
    expect(imageSize(gif(64, 80), "gif")).toEqual({ width: 64, height: 80 });
    expect(imageSize(webpX(56, 72), "webp")).toEqual({ width: 56, height: 72 });
    expect(imageSize(new TextEncoder().encode(svg()), "svg")).toEqual({ width: 56, height: 72 });
    expect(imageSize(new TextEncoder().encode(svg("", 'viewBox="0 0 28 36"')), "svg")).toEqual({ width: 28, height: 36 });
    expect(imageSize(new Uint8Array(4), "png")).toBeNull();
  });
});

describe("fallbacks", () => {
  const idleOnly = parseManifest(JSON.stringify({ ...GOOD, agents: { implementer: { images: { idle: "i.png" } } } })).manifest!;

  it("an idle-only skin works in every state", () => {
    for (const s of SOLDIER_STATES) expect(resolveImage(idleOnly, "implementer", s)).toBe("i.png");
  });

  it("a missing state uses idle; a missing agent uses the built-in silhouette", () => {
    const m = parseManifest(JSON.stringify(GOOD)).manifest!;
    expect(resolveImage(m, "quick-fixer", "working")).toBe("b.png");
    expect(resolveImage(m, "quick-fixer", "waiting")).toBe("a.png");
    expect(resolveImage(m, "reviewer", "idle")).toBeNull();
    expect(resolveImage(null, "reviewer", "idle")).toBeNull();
  });
});

describe("Validate skin (files)", () => {
  it("finds missing files, wrong sizes and unsafe SVGs, and drops the bad images", () => {
    const root = skinDir({
      "skin.json": JSON.stringify({ ...GOOD, agents: { "quick-fixer": { images: { idle: "a.png", working: "w.svg", rising: "gone.png", waiting: "bad.svg" } } } }),
      "a.png": png(64, 64),
      "w.svg": svg(),
      "bad.svg": svg("<script>alert(1)</script>"),
    });
    const r = validateSkin("test-skin", root);
    const text = r.problems.map((p) => `${p.level}: ${p.message}`).join("\n");
    expect(text).toMatch(/error: .*gone\.png.*missing/);
    expect(text).toMatch(/error: .*bad\.svg.*unsafe SVG.*<script>/);
    expect(text).toMatch(/warning: .*a\.png.*64×64.*56×72/);
    expect(r.ok).toBe(false);
    expect(r.manifest!.agents["quick-fixer"].images).toEqual({ idle: "a.png", working: "w.svg" });
    expect(resolveImage(r.manifest, "quick-fixer", "waiting")).toBe("a.png"); // the unsafe one falls back to idle
  });

  it("refuses ids that could leave public/skins", () => {
    for (const id of ["..", "../x", "A", "a/b", "a\\b"]) expect(validateSkin(id).problems[0].message).toMatch(/lowercase letters/);
  });

  it("the shipped example skin is clean and listed", () => {
    expect(validateSkin("ember-sigils")).toMatchObject({ ok: true, problems: [] });
    expect(listSkins().map((s) => s.id)).toContain("ember-sigils");
  });
});
