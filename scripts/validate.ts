#!/usr/bin/env node
// Validates package records under data/ and examples/.
// Zero dependencies: run with `node scripts/validate.ts`.
//
// Supports:
// - Sharded JSONL (`data/stickers/<000..999>.jsonl`, `data/emojis/<00..ff>.jsonl`)
// - Flat JSON (`data/<type>/<packageId>.json`, `examples/<type>/<packageId>.json`)
// - Legacy sharded JSON (`data/<type>/<last2>/<packageId>.json`)
//
// Exits 1 if any file fails schema, layout, review, keyword-dump, cross-file ID, or canonical checks.
import { readFileSync } from "node:fs";
import path from "node:path";
import { canonicalLine, canonicalStringify } from "./lib/json.ts";
import { collectUnsupportedKeywords } from "./lib/schema.ts";
import { checkPackage } from "./lib/records.ts";
import { ROOT, discoverPackageEntries, numCompare, toPackageEntry } from "./lib/fs.ts";
import { isJsonlEntry } from "./lib/store.ts";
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

function extractItemSummaries(
  record: unknown
): { type: string; packageId: string; items: ParsedItemSummary[] } | null {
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
  let totalPackages = 0;
  const seenGlobalPackages = new Map<string, string>();
  const seenGlobalIds = new Map<string, string>();
  const crossFileErrors: string[] = [];
  const descriptionCounts = new Map<string, number>();

  for (const file of unmatched) {
    console.error(
      `FAIL ${file}\n  - not a package path (expected data/<stickers|emojis>/<shard>.jsonl or [<shard>/]<packageId>.json)`
    );
    failed++;
  }

  const trackCrossFile = (
    record: unknown,
    sourceLabel: string,
    isDataRecord: boolean
  ): void => {
    if (!isDataRecord || (!checkCrossFile && !warnDuplicates)) return;
    const summary = extractItemSummaries(record);
    if (!summary) return;
    if (checkCrossFile) {
      const pkgKey = `${summary.type}:${summary.packageId}`;
      const prevPkg = seenGlobalPackages.get(pkgKey);
      if (prevPkg && prevPkg !== sourceLabel) {
        crossFileErrors.push(
          `duplicate package_id "${summary.packageId}" (${summary.type}) in ${sourceLabel} (first seen in ${prevPkg})`
        );
      } else {
        seenGlobalPackages.set(pkgKey, sourceLabel);
      }
    }
    for (const item of summary.items) {
      if (checkCrossFile) {
        const globalKey =
          summary.type === "emoji"
            ? `${summary.type}:${summary.packageId}:${item.id}`
            : `${summary.type}:${item.id}`;
        const prevFile = seenGlobalIds.get(globalKey);
        if (prevFile && prevFile !== sourceLabel) {
          crossFileErrors.push(
            `duplicate global asset_id "${item.id}" (${summary.type}) in ${sourceLabel} (first seen in ${prevFile})`
          );
        } else {
          seenGlobalIds.set(globalKey, sourceLabel);
        }
      }
      if (warnDuplicates && item.descriptionJa) {
        descriptionCounts.set(
          item.descriptionJa,
          (descriptionCounts.get(item.descriptionJa) ?? 0) + 1
        );
      }
    }
  };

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

    const isDataRecord = entry.file.startsWith("data/");

    if (isJsonlEntry(entry)) {
      const errors: string[] = [];
      if (raw.includes("\r")) {
        errors.push("file contains CRLF line endings (expected LF)");
      }
      if (raw.length > 0 && !raw.endsWith("\n")) {
        errors.push("file must end with a single trailing newline");
      }
      const lines = raw.endsWith("\n") ? raw.slice(0, -1).split("\n") : raw.split("\n");
      let prevPkgId: string | null = null;
      let shardPkgs = 0;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (line === "") {
          if (lines.length === 1 && raw === "") continue;
          errors.push(`line ${i + 1}: unexpected blank line`);
          continue;
        }
        let record: unknown;
        try {
          record = JSON.parse(line);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`line ${i + 1}: invalid JSON: ${msg}`);
          continue;
        }
        shardPkgs++;
        totalPackages++;
        const pkgErrors = checkPackage(schema, record, {
          typeDir: entry.typeDir,
          shard: entry.shard,
        });
        for (const e of pkgErrors) {
          errors.push(`line ${i + 1}: ${e.replace(/^: /, "(root): ")}`);
        }
        if (line !== canonicalLine(record)) {
          errors.push(`line ${i + 1}: not in canonical form (run \`node scripts/format.ts\`)`);
        }
        const recObj =
          record !== null && typeof record === "object" && !Array.isArray(record)
            ? (record as Record<string, unknown>)
            : null;
        const pkgId = typeof recObj?.package_id === "string" ? recObj.package_id : null;
        if (pkgId !== null) {
          if (prevPkgId !== null) {
            const cmp = numCompare(prevPkgId, pkgId);
            if (cmp === 0) {
              errors.push(`line ${i + 1}: duplicate package_id "${pkgId}" in shard`);
            } else if (cmp > 0) {
              errors.push(
                `line ${i + 1}: packages must be sorted by ascending package_id ("${pkgId}" after "${prevPkgId}")`
              );
            }
          }
          prevPkgId = pkgId;
        }
        trackCrossFile(record, `${entry.file}:${i + 1}`, isDataRecord);
      }

      if (errors.length > 0) {
        failed++;
        console.error(`FAIL ${entry.file}`);
        for (const e of errors.slice(0, 25)) console.error(`  - ${e}`);
        if (errors.length > 25) console.error(`  ... and ${errors.length - 25} more`);
      } else {
        console.log(`ok   ${entry.file} (${shardPkgs} pkg)`);
      }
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

    totalPackages++;
    const errors = checkPackage(schema, record, entry);
    if (raw !== canonicalStringify(record)) {
      errors.push("file is not in canonical form (run `node scripts/format.ts`)");
    }

    trackCrossFile(record, entry.file, isDataRecord);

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
  console.log(`\nAll ${entries.length} file(s) (${totalPackages} package(s)) valid.`);
}

main();
