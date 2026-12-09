#!/usr/bin/env node
// Validates package records under data/ and examples/.
// Zero dependencies: run with `node scripts/validate.ts`.
//
// Usage:
//   node scripts/validate.ts                     # every file under data/ and examples/ (+ cross-file ID check)
//   node scripts/validate.ts <file>...           # only the given files (incremental CI)
//   node scripts/validate.ts --cross-file        # enforce cross-file asset_id uniqueness
//   node scripts/validate.ts --warn-duplicates   # warn about repeated boilerplate descriptions
//
// Supports both flat (`data/<type>/<packageId>.json`) and sharded
// (`data/<type>/<last2>/<packageId>.json`) layouts.
// Exits 1 if any file fails schema, layout, review, keyword-dump, cross-file ID, or canonical checks.
import { readFileSync } from "node:fs";
import path from "node:path";
import { canonicalStringify } from "./lib/json.ts";
import { collectUnsupportedKeywords } from "./lib/schema.ts";
import { checkPackage } from "./lib/records.ts";
import { ROOT, discoverPackageEntries, toPackageEntry } from "./lib/fs.ts";
import type { JsonSchema, PackageEntry } from "./lib/types.ts";

const SCHEMA_PATH = path.join(ROOT, "schema", "package.schema.json");

function usage(): void {
  console.log(
    [
      "Usage: node scripts/validate.ts [options] [<file>...]",
      "",
      "  <file>...          Validate only the specified files (incremental CI)",
      "  --cross-file       Check for duplicate asset IDs across packages (default on full scan)",
      "  --warn-duplicates  Warn when identical description.ja appears 3+ times across packages",
      "  -h, --help         Show this help message",
    ].join("\n")
  );
}

interface ParsedItemSummary {
  id: string;
  descriptionJa?: string;
}

function extractItemSummaries(record: unknown): { type: string; packageId: string; items: ParsedItemSummary[] } | null {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  const rec = record as Record<string, unknown>;
  if (typeof rec.type !== "string" || !Array.isArray(rec.items)) return null;
  const packageId = typeof rec.package_id === "string" ? rec.package_id : "";
  const items: ParsedItemSummary[] = [];
  for (const rawItem of rec.items) {
    if (rawItem === null || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
    const item = rawItem as Record<string, unknown>;
    if (typeof item.id !== "string") continue;
    const desc = item.description;
    const descriptionJa =
      desc !== null && typeof desc === "object" && !Array.isArray(desc)
        ? typeof (desc as Record<string, unknown>).ja === "string"
          ? ((desc as Record<string, unknown>).ja as string).trim()
          : undefined
        : undefined;
    items.push({ id: item.id, descriptionJa });
  }
  return { type: rec.type, packageId, items };
}

function main(): void {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes("--help") || rawArgs.includes("-h")) {
    usage();
    return;
  }

  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as JsonSchema;
  const unsupported = collectUnsupportedKeywords(schema);
  if (unsupported.length > 0) {
    console.error("schema uses keywords this validator does not implement:");
    for (const u of unsupported) console.error(`  - ${u}`);
    process.exit(1);
  }

  const fileArgs = rawArgs.filter((a) => !a.startsWith("-"));
  const checkCrossFile = rawArgs.includes("--cross-file") || fileArgs.length === 0;
  const warnDuplicates = rawArgs.includes("--warn-duplicates");

  let entries: PackageEntry[];
  const unmatched: string[] = [];

  if (fileArgs.length > 0) {
    entries = [];
    for (const arg of fileArgs) {
      const entry = toPackageEntry(arg);
      if (entry) {
        entries.push(entry);
      } else if (
        path.relative(ROOT, path.resolve(ROOT, arg)).split(path.sep).join("/").startsWith("data/")
      ) {
        unmatched.push(arg);
      }
    }
  } else {
    entries = discoverPackageEntries();
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  if (entries.length === 0 && unmatched.length === 0) {
    console.log("No records to validate.");
  }

  let failed = 0;
  const seenGlobalIds = new Map<string, string>();
  const crossFileErrors: string[] = [];
  const descriptionCounts = new Map<string, number>();

  for (const file of unmatched) {
    console.error(
      `FAIL ${file}\n  - not a package path (expected data/<stickers|emojis>/[<shard>/]<packageId>.json)`
    );
    failed++;
  }

  for (const entry of entries) {
    let raw: string;
    try {
      raw = readFileSync(path.join(ROOT, entry.file), "utf8");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`FAIL ${entry.file}\n  - cannot read file: ${msg}`);
      failed++;
      continue;
    }

    let record: unknown;
    try {
      record = JSON.parse(raw);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`FAIL ${entry.file}\n  - invalid JSON: ${msg}`);
      failed++;
      continue;
    }

    const errors = checkPackage(schema, record, entry);
    if (raw !== canonicalStringify(record)) {
      errors.push("file is not in canonical form (run `node scripts/format.ts`)");
    }

    const isDataRecord = entry.file.startsWith("data/");
    if (isDataRecord && (checkCrossFile || warnDuplicates)) {
      const summary = extractItemSummaries(record);
      if (summary) {
        for (const item of summary.items) {
          if (checkCrossFile) {
            const globalKey =
              summary.type === "emoji"
                ? `${summary.type}:${summary.packageId}:${item.id}`
                : `${summary.type}:${item.id}`;
            const prevFile = seenGlobalIds.get(globalKey);
            if (prevFile && prevFile !== entry.file) {
              crossFileErrors.push(
                `duplicate global asset_id "${item.id}" (${summary.type}) in ${entry.file} (first seen in ${prevFile})`
              );
            } else {
              seenGlobalIds.set(globalKey, entry.file);
            }
          }
          if (warnDuplicates && item.descriptionJa) {
            descriptionCounts.set(
              item.descriptionJa,
              (descriptionCounts.get(item.descriptionJa) ?? 0) + 1
            );
          }
        }
      }
    }

    if (errors.length > 0) {
      failed++;
      console.error(`FAIL ${entry.file}`);
      for (const e of errors) console.error(`  - ${e.replace(/^: /, "(root): ")}`);
    } else {
      console.log(`ok   ${entry.file}`);
    }
  }

  if (warnDuplicates) {
    const repeated = [...descriptionCounts.entries()]
      .filter(([, count]) => count >= 3)
      .sort((a, b) => b[1] - a[1]);
    if (repeated.length > 0) {
      console.error(`\nWARN ${repeated.length} description.ja string(s) appear 3+ times across data/:`);
      for (const [text, count] of repeated.slice(0, 10)) {
        console.error(`  - (${count}x) ${text}`);
      }
    }
  }

  if (crossFileErrors.length > 0) {
    console.error(`\nFAIL cross-file uniqueness (${crossFileErrors.length} conflict(s)):`);
    for (const err of crossFileErrors.slice(0, 20)) {
      console.error(`  - ${err}`);
    }
    if (crossFileErrors.length > 20) {
      console.error(`  ... and ${crossFileErrors.length - 20} more`);
    }
    process.exit(1);
  }

  if (failed > 0) {
    console.error(`\n${failed} of ${entries.length + unmatched.length} file(s) failed validation.`);
    process.exit(1);
  }
  console.log(`\nAll ${entries.length} file(s) valid.`);
}

main();
