#!/usr/bin/env node
// Rewrites data/ and examples/ records into canonical form:
// - .json: UTF-8 without BOM, LF newlines, keys sorted recursively, 2-space indent, trailing newline
// - .jsonl shards: UTF-8 without BOM, LF newlines, 1 canonical compact JSON package per line,
//   sorted ascending by package_id, single trailing newline.
//
//   node scripts/format.ts           # normalize files in place
//   node scripts/format.ts --check   # exit 1 if any file is not normalized
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listDataFiles, numCompare, ROOTS, TYPE_DIRS } from "./lib/fs.ts";
import { canonicalLine, canonicalStringify } from "./lib/json.ts";
import type { PackageRecord } from "./lib/types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const check = process.argv.includes("--check");
let changed = 0;
let broken = 0;

for (const root of ROOTS) {
  for (const typeDir of TYPE_DIRS) {
    for (const rel of listDataFiles(path.join(ROOT, root, typeDir))) {
      const full = path.join(ROOT, root, typeDir, rel);
      const display = `${root}/${typeDir}/${rel}`.replace(/\\/g, "/");
      const raw = readFileSync(full, "utf8");

      if (rel.endsWith(".jsonl")) {
        const lines = raw.split("\n");
        const pkgs: PackageRecord[] = [];
        let parseFailed = false;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!;
          if (line.trim() === "") continue;
          try {
            pkgs.push(JSON.parse(line) as PackageRecord);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            console.error(`invalid JSONL, left unchanged: ${display}:${i + 1} (${message})`);
            parseFailed = true;
            broken++;
            break;
          }
        }
        if (parseFailed) continue;
        pkgs.sort((a, b) => numCompare(String(a.package_id ?? ""), String(b.package_id ?? "")));
        const canonical = pkgs.length > 0 ? pkgs.map((p) => canonicalLine(p)).join("\n") + "\n" : "";
        if (raw === canonical) continue;
        if (check) {
          console.error(`not canonical: ${display}`);
          changed++;
        } else {
          writeFileSync(full, canonical, "utf8");
          console.log(`formatted ${display}`);
          changed++;
        }
        continue;
      }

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
    console.error(`\n${broken} file(s) are not valid JSON/JSONL.`);
  }
  if (changed > 0 || broken > 0) process.exit(1);
  console.log("All files are canonical.");
} else {
  console.log(`\nFormatted ${changed} file(s).`);
  if (broken > 0) process.exit(1);
}
