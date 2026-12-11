// Canonical JSON serialization shared by scripts.
// Determinism contract: UTF-8 without BOM, LF newlines, keys sorted
// recursively, 2-space indent for .json / compact single-line for .jsonl,
// single trailing newline.
export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      out[key] = canonicalize(record[key]);
    }
    return out;
  }
  return value;
}

export function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value), null, 2) + "\n";
}

export function canonicalLine(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}
