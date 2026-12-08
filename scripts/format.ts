#!/usr/bin/env node
// Rewrites data/ and examples/ records into canonical form:
// UTF-8 without BOM, LF newlines, keys sorted recursively, 2-space indent,
// single trailing newline. Zero dependencies.
//
//   node scripts/format.ts           # normalize files in place
//   node scripts/format.ts --check   # exit 1 if any file is not normalized
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listJsonFiles, ROOTS, TYPE_DIRS } from "./lib/fs.ts";
import { canonicalStringify } from "./lib/json.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const check = process.argv.includes("--check");
let changed = 0;
let broken = 0;

for (const root of ROOTS) {
  for (const typeDir of TYPE_DIRS) {
    for (const rel of listJsonFiles(path.join(ROOT, root, typeDir))) {
      const full = path.join(ROOT, root, typeDir, rel);
      const display = `${root}/${typeDir}/${rel}`.replace(/\\/g, "/");
      const raw = readFileSync(full, "utf8");
      let record: unknown;
      try {
        record = JSON.parse(raw);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`invalid JSON, left unchanged: ${display} (${message})`);
        broken++;
        continue;
      }
      const canonical = canonicalStringify(record);
      if (raw === canonical) continue;
      if (check) {
        console.error(`not canonical: ${display}`);
        changed++;
      } else {
        writeFileSync(full, canonical, "utf8");
        console.log(`formatted ${display}`);
        changed++;
      }
    }
  }
}

if (check) {
  if (changed > 0) {
    console.error(`\n${changed} file(s) are not canonical. Run \`node scripts/format.ts\`.`);
  }
  if (broken > 0) {
    console.error(`\n${broken} file(s) are not valid JSON.`);
  }
  if (changed > 0 || broken > 0) process.exit(1);
  console.log("All files are canonical.");
} else {
  console.log(`\nFormatted ${changed} file(s).`);
  if (broken > 0) process.exit(1);
}
