import { describe, expect, it } from "vitest";
import { maskSecrets } from "../src/store/mask";

describe("maskSecrets", () => {
  it.each([
    ["key sk-ant-api03-abcdefghijklmnop here", "key [masked] here"],
    ["ghp_abcdefghijklmnopqrstuvwxyz0123", "[masked]"],
    ["github_pat_11ABCDEFG0123456789_abcdefghij", "[masked]"],
    ["AKIAABCDEFGHIJKLMNOP", "[masked]"],
    ["password=hunter22", "password=[masked]"],
    ['"api_key": "abcd1234"', '"api_key": "[masked]"'],
    ["Authorization: Bearer abc.def.ghi123", "Authorization: Bearer [masked]"],
  ])("masks %s", (input, expected) => {
    expect(maskSecrets(input)).toBe(expected);
  });

  it("leaves normal text alone", () => {
    const text = "Fixed the typo in src/strings.ts (Retruns -> Returns). Tests: 8 passed.";
    expect(maskSecrets(text)).toBe(text);
  });

  it("passes null through", () => expect(maskSecrets(null)).toBeNull());
});
