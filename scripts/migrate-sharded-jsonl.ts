#!/usr/bin/env node
// Migrates legacy individual data/<stickers|emojis>/[<last2>/]<packageId>.json files
// into sharded compact JSONL files:
//   data/stickers/<000..999>.jsonl  (1,000 shards max)
//   data/emojis/<00..ff>.jsonl      (256 shards max)
// Verifies 100% package and item count preservation before removing legacy files.
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import {
  ROOT,
  TYPE_DIRS,
  listJsonFiles,
  packageShardName,
  packageShardRelPath,
} from "./lib/fs.ts";
import { readEntryPackages, writeEntryPackages } from "./lib/store.ts";
import type { PackageRecord, TypeDir } from "./lib/types.ts";

function main(): void {
  const buckets = new Map<
    string,
    { typeDir: TypeDir; shard: string; byId: Map<string, PackageRecord> }
  >();
  const legacyFiles: string[] = [];
  let sourcePackages = 0;
  let sourceItems = 0;

  for (const typeDir of TYPE_DIRS) {
    const dir = path.join(ROOT, "data", typeDir);
    for (const rel of listJsonFiles(dir)) {
      const full = path.join(dir, rel);
      const pkg = JSON.parse(readFileSync(full, "utf8")) as PackageRecord;
      sourcePackages++;
      sourceItems += pkg.items.length;
      legacyFiles.push(full);

      const shard = packageShardName(typeDir, pkg.package_id);
      const relPath = packageShardRelPath(typeDir, pkg.package_id);
      let bucket = buckets.get(relPath);
      if (!bucket) {
        bucket = { typeDir, shard, byId: new Map<string, PackageRecord>() };
        // Merge with any already-migrated shard content
        const existing = readEntryPackages({
          file: relPath,
          typeDir,
          shard,
          format: "jsonl",
        });
        for (const e of existing) bucket.byId.set(e.package_id, e);
        buckets.set(relPath, bucket);
      }
      bucket.byId.set(pkg.package_id, pkg);
    }
  }

  if (legacyFiles.length === 0) {
    console.log("No legacy .json files found under data/. Nothing to migrate.");
    return;
  }

  let writtenPackages = 0;
  let writtenItems = 0;
  for (const [relPath, bucket] of buckets.entries()) {
    const pkgs = [...bucket.byId.values()];
    writeEntryPackages(
      { file: relPath, typeDir: bucket.typeDir, shard: bucket.shard, format: "jsonl" },
      pkgs
    );
    writtenPackages += pkgs.length;
    for (const p of pkgs) writtenItems += p.items.length;
  }

  if (writtenPackages < sourcePackages || writtenItems < sourceItems) {
    throw new Error(
      `Verification failed: source (${sourcePackages} pkg / ${sourceItems} items) vs written (${writtenPackages} pkg / ${writtenItems} items)`
    );
  }

  for (const full of legacyFiles) {
    rmSync(full, { force: true });
  }

  // Remove now-empty legacy shard subdirectories under data/stickers and data/emojis
  for (const typeDir of TYPE_DIRS) {
    const dir = path.join(ROOT, "data", typeDir);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(dir, entry.name);
      if (readdirSync(sub).length === 0) {
        rmSync(sub, { recursive: true, force: true });
      }
    }
  }

  console.log(
    `Migrated ${legacyFiles.length} legacy .json file(s) (${sourceItems} items) into ${buckets.size} sharded .jsonl file(s).`
  );
}

main();
