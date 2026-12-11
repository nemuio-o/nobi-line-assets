// Package-level rules that JSON Schema alone cannot express:
// - path layout matches `type` and `package_id` (and optional 2-char or 3-char shard)
// - sticker package_id is numeric; emoji package_id is numeric or 24-hex productId
// - item `id`s are unique and sorted ascending
// - type-specific fields (sticker has resource_type, emoji does not)
// - review status is internally consistent
// - description is not a keyword dump (see docs/data-model.md)
import { validateAgainst } from "./schema.ts";
import type { JsonSchema, PackageContext } from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function norm(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

function keywordDumpLang(item: Record<string, unknown>): "ja" | "en" | null {
  const provenance = isRecord(item.provenance) ? item.provenance : null;
  const raw = Array.isArray(provenance?.keywords_raw) ? provenance.keywords_raw : [];
  const tokens = raw
    .filter((t): t is string => typeof t === "string")
    .map(norm)
    .filter(Boolean);
  if (tokens.length === 0) return null;
  const joined = tokens.join("");
  const description = isRecord(item.description) ? item.description : null;
  for (const lang of ["ja", "en"] as const) {
    const value = description?.[lang];
    if (typeof value !== "string" || value.trim() === "") continue;
    const nd = norm(value);
    if (nd && (nd === joined || tokens.includes(nd))) return lang;
  }
  return null;
}

export function checkPackage(
  schema: JsonSchema,
  record: unknown,
  ctx: PackageContext
): string[] {
  const errors = validateAgainst(schema, record);
  const rec = isRecord(record) ? record : {};

  const wantType =
    ctx.typeDir === "stickers" ? "sticker" : ctx.typeDir === "emojis" ? "emoji" : null;
  if (!wantType) {
    errors.push(`unknown data directory "${ctx.typeDir}" (expected stickers/ or emojis/)`);
  } else {
    if (rec.type !== wantType) {
      errors.push(`type is "${String(rec.type)}" but file is under ${ctx.typeDir}/`);
    }
    if (ctx.packageId !== undefined && String(rec.package_id) !== ctx.packageId) {
      errors.push(`package_id "${String(rec.package_id)}" != filename "${ctx.packageId}"`);
    }
    if (
      wantType === "sticker" &&
      typeof rec.package_id === "string" &&
      !/^[0-9]+$/.test(rec.package_id)
    ) {
      errors.push(`sticker package_id "${rec.package_id}" must be digits only`);
    }
    if (
      wantType === "emoji" &&
      typeof rec.package_id === "string" &&
      !/^([0-9]+|[0-9a-f]{24})$/.test(rec.package_id)
    ) {
      errors.push(`emoji package_id "${rec.package_id}" must be digits or 24-char lowercase hex`);
    }
    if (ctx.shard !== undefined && typeof rec.package_id === "string") {
      const shardLen = ctx.shard.length;
      const expectedShard = rec.package_id.padStart(shardLen, "0").slice(-shardLen);
      if (ctx.shard !== expectedShard) {
        errors.push(
          `shard "${ctx.shard}" != expected "${expectedShard}" for package_id "${rec.package_id}"`
        );
      }
    }
  }

  const items = Array.isArray(rec.items) ? rec.items : [];
  const seen = new Set<string>();
  let prev: bigint | null = null;
  items.forEach((item, i) => {
    if (!isRecord(item)) return;
    const p = `/items/${i}`;
    const id = item.id;
    if (typeof id === "string") {
      if (seen.has(id)) errors.push(`${p}: duplicate item id "${id}"`);
      seen.add(id);
      if (/^[0-9]+$/.test(id)) {
        const n = BigInt(id);
        if (prev !== null && n < prev) errors.push(`${p}: items must be sorted by ascending id`);
        prev = n;
      }
    }
    if (wantType === "sticker" && item.resource_type === undefined) {
      errors.push(`${p}: sticker items require resource_type`);
    }
    if (wantType === "emoji" && item.resource_type !== undefined) {
      errors.push(`${p}: emoji items must not have resource_type`);
    }
    const review = item.review;
    if (isRecord(review)) {
      if (review.status === "reviewed") {
        if (!review.reviewed_by) errors.push(`${p}/review: status "reviewed" requires reviewed_by`);
        if (!review.reviewed_at) errors.push(`${p}/review: status "reviewed" requires reviewed_at`);
      } else if (review.status === "draft") {
        if (review.reviewed_by || review.reviewed_at) {
          errors.push(`${p}/review: status "draft" must not set reviewed_by/reviewed_at`);
        }
      }
    }
    const dumpLang = keywordDumpLang(item);
    if (dumpLang) {
      errors.push(`${p}/description/${dumpLang}: looks like a keyword dump, not a description`);
    }
  });

  return errors;
}
