// Masks anything that looks like a secret before it reaches the database or the UI.
// Errs on the side of masking: a false positive is harmless, a leaked token is not.

const PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{10,}/g, // Anthropic keys
  /sk-[A-Za-z0-9_-]{20,}/g, // OpenAI-style keys
  /gh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /github_pat_[A-Za-z0-9_]{20,}/g, // GitHub fine-grained tokens
  /AKIA[0-9A-Z]{16}/g, // AWS access key ids
  /xox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack tokens
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWTs
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

// "password=hunter2", "api_key: abc", "Authorization: Bearer abc" -> keep the name, mask the value
const KEY_VALUE = /\b((?:api[_-]?key|token|secret|password|passwd|auth|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?)([^\s"',;]{4,})/gi;
const BEARER = /\b(bearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi;

export const MASK = "[masked]";

export function maskSecrets(text: string): string;
export function maskSecrets(text: string | null | undefined): string | null | undefined;
export function maskSecrets(text: string | null | undefined) {
  if (text == null) return text;
  let out = text;
  for (const re of PATTERNS) out = out.replace(re, MASK);
  out = out.replace(KEY_VALUE, (_m, name: string) => name + MASK);
  out = out.replace(BEARER, (_m, name: string) => name + MASK);
  return out;
}
