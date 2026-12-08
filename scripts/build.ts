#!/usr/bin/env node
// Builds distribution artifacts from data/ (NOT examples/). These are not
// committed; release.yml attaches them to GitHub Releases.
//
//   node scripts/build.ts [--out <dir>] [--include-draft] [--write-stats]
//
// By default only items with review.status "reviewed" are emitted; pass
// --include-draft to include drafts too. Excluded drafts are counted in the manifest.
// Pass --write-stats to also refresh root `stats.json` (used by dynamic README badges).
//
// Output:
//   <dir>/stamponomy.jsonl   one asset per line, deterministic (sorted, keys sorted)
//   <dir>/manifest.json      counts and provenance of the build
//   <dir>/SHA256SUMS         checksum of stamponomy.jsonl
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listJsonFiles, numCompare, TYPE_DIRS } from "./lib/fs.ts";
import { canonicalize, canonicalStringify } from "./lib/json.ts";
import type { Manifest, PackageRecord, StamponomyRecord, Stats } from "./lib/types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const argv = process.argv.slice(2);
let outArg = "dist";
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--out") {
    const next = argv[i + 1];
    if (!next) {
      console.error("--out requires a directory");
      process.exit(1);
    }
    outArg = next;
  }
}
const outDir = path.resolve(ROOT, outArg);
const includeDraft = argv.includes("--include-draft");
const writeStats = argv.includes("--write-stats");

const records: StamponomyRecord[] = [];
const packageStatus: Record<string, number> = { active: 0, retired: 0 };
const allByType: Record<string, number> = { sticker: 0, emoji: 0 };
const allByReview: Record<string, number> = { draft: 0, reviewed: 0 };
let packages = 0;
let draftsExcluded = 0;

for (const typeDir of TYPE_DIRS) {
  for (const rel of listJsonFiles(path.join(ROOT, "data", typeDir))) {
    const pkg = JSON.parse(
      readFileSync(path.join(ROOT, "data", typeDir, rel), "utf8")
    ) as PackageRecord;
    packages++;
    packageStatus[pkg.status] = (packageStatus[pkg.status] ?? 0) + 1;
    for (const item of pkg.items) {
      allByType[pkg.type] = (allByType[pkg.type] ?? 0) + 1;
      const revStatus = item.review?.status ?? "unknown";
      allByReview[revStatus] = (allByReview[revStatus] ?? 0) + 1;
      if (!includeDraft && revStatus !== "reviewed") {
        draftsExcluded++;
        continue;
      }
      const record: StamponomyRecord = {
        asset_type: pkg.type,
        package_id: pkg.package_id,
        package_status: pkg.status,
        asset_id: item.id,
        name: item.name,
        emotion: item.emotion,
        description: item.description,
        provenance: item.provenance,
        review: item.review,
      };
      if (item.resource_type !== undefined) record.resource_type = item.resource_type;
      if (item.intent !== undefined) record.intent = item.intent;
      if (item.tags !== undefined) record.tags = item.tags;
      if (item.has_text !== undefined) record.has_text = item.has_text;
      if (item.text_ja !== undefined) record.text_ja = item.text_ja;
      if (item.motif !== undefined) record.motif = item.motif;
      if (item.style !== undefined) record.style = item.style;
      if (item.contributors !== undefined) record.contributors = item.contributors;
      if (item.updated_at !== undefined) record.updated_at = item.updated_at;
      records.push(record);
    }
  }
}

records.sort(
  (a, b) =>
    (a.asset_type < b.asset_type ? -1 : a.asset_type > b.asset_type ? 1 : 0) ||
    numCompare(a.package_id, b.package_id) ||
    numCompare(a.asset_id, b.asset_id)
);

const jsonl =
  records.map((r) => JSON.stringify(canonicalize(r))).join("\n") +
  (records.length ? "\n" : "");

const byType: Record<string, number> = {};
const byReview: Record<string, number> = {};
for (const r of records) {
  byType[r.asset_type] = (byType[r.asset_type] ?? 0) + 1;
  const status = r.review?.status ?? "unknown";
  byReview[status] = (byReview[status] ?? 0) + 1;
}

const manifest: Manifest = {
  schema_version: 1,
  source_commit: process.env.GITHUB_SHA ?? null,
  include_draft: includeDraft,
  packages,
  items: records.length,
  drafts_excluded: draftsExcluded,
  by_type: byType,
  by_review_status: byReview,
  by_package_status: packageStatus,
};

mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "stamponomy.jsonl"), jsonl, "utf8");
writeFileSync(path.join(outDir, "manifest.json"), canonicalStringify(manifest), "utf8");

const sha = createHash("sha256").update(jsonl, "utf8").digest("hex");
writeFileSync(path.join(outDir, "SHA256SUMS"), `${sha}  stamponomy.jsonl\n`, "utf8");

if (writeStats) {
  const stats: Stats = {
    schema_version: 1,
    packages,
    records: (allByType.sticker ?? 0) + (allByType.emoji ?? 0),
    stickers: allByType.sticker ?? 0,
    emojis: allByType.emoji ?? 0,
    reviewed: allByReview.reviewed ?? 0,
    draft: allByReview.draft ?? 0,
    updated_at: new Date().toISOString().slice(0, 10),
  };
  writeFileSync(path.join(ROOT, "stats.json"), canonicalStringify(stats), "utf8");
  console.log(`Updated stats.json (${stats.records} total records from ${stats.packages} packages)`);
}

console.log(
  `Built ${records.length} record(s) from ${packages} package(s)` +
    (draftsExcluded ? ` (${draftsExcluded} draft item(s) excluded)` : "") +
    ` into ${path.relative(ROOT, outDir) || "."}`
);
