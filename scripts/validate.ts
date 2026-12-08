#!/usr/bin/env node
// Validates package records under data/ and examples/.
// Zero dependencies: run with `node scripts/validate.ts`.
//
// Usage:
//   node scripts/validate.ts            # every file under data/ and examples/
//   node scripts/validate.ts <file>...  # only the given files (incremental CI)
//
// Supports both flat (`data/<type>/<packageId>.json`) and sharded
// (`data/<type>/<last2>/<packageId>.json`) layouts.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverAll, toEntry } from "./lib/fs.ts";
import { canonicalStringify } from "./lib/json.ts";
import { checkPackage } from "./lib/records.ts";
import { collectUnsupportedKeywords } from "./lib/schema.ts";
import type { JsonSchema, PackageEntry } from "./lib/types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_PATH = path.join(ROOT, "schema", "package.schema.json");

function main(): void {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as JsonSchema;
  const unsupported = collectUnsupportedKeywords(schema);
  if (unsupported.length > 0) {
    console.error("schema uses keywords this validator does not implement:");
    for (const u of unsupported) console.error(`  - ${u}`);
    process.exit(1);
  }

  const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  let entries: PackageEntry[];
  const unmatched: string[] = [];
  if (args.length > 0) {
    entries = [];
    for (const arg of args) {
      const entry = toEntry(ROOT, arg);
      if (entry) {
        entries.push(entry);
      } else if (
        path.relative(ROOT, path.resolve(ROOT, arg)).split(path.sep).join("/").startsWith("data/")
      ) {
        unmatched.push(arg);
      }
    }
  } else {
    entries = discoverAll(ROOT);
  }
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  if (entries.length === 0 && unmatched.length === 0) {
    console.log("No records to validate.");
  }

  let failed = 0;
  for (const file of unmatched) {
    console.error(
      `FAIL ${file}\n  - not a package path (expected data/<stickers|emojis>/[<shard>/]<packageId>.json)`
    );
    failed++;
  }
  for (const entry of entries) {
    const raw = readFileSync(path.join(ROOT, entry.file), "utf8");
    let record: unknown;
    try {
      record = JSON.parse(raw);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`FAIL ${entry.file}\n  - invalid JSON: ${message}`);
      failed++;
      continue;
    }
    const errors = checkPackage(schema, record, entry);
    if (raw !== canonicalStringify(record)) {
      errors.push("file is not in canonical form (run `node scripts/format.ts`)");
    }
    if (errors.length > 0) {
      failed++;
      console.error(`FAIL ${entry.file}`);
      for (const e of errors) console.error(`  - ${e.replace(/^: /, "(root): ")}`);
    } else {
      console.log(`ok   ${entry.file}`);
    }
  }

  if (failed > 0) {
    console.error(`\n${failed} of ${entries.length + unmatched.length} file(s) failed validation.`);
    process.exit(1);
  }
  console.log(`\nAll ${entries.length} file(s) valid.`);
}

main();
