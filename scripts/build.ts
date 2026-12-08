#!/usr/bin/env node
// Builds distribution artifacts from data/ (NOT examples/). These are not
// committed; release.yml attaches them to GitHub Releases.
//
//   node scripts/build.ts [--out <dir>] [--include-draft] [--write-stats] [--sqlite]
//
// By default only items with review.status "reviewed" are emitted; pass
// --include-draft to include drafts too. Excluded drafts are counted in the manifest.
// Pass --write-stats to also refresh root `stats.json` (used by dynamic README badges).
// Pass --sqlite to also emit `stamponomy.sqlite` with FTS5 full-text index (Node 24+ node:sqlite).
//
// Output:
//   <dir>/stamponomy.jsonl   one asset per line, deterministic (sorted, keys sorted)
//   <dir>/manifest.json      counts and provenance of the build
//   <dir>/SHA256SUMS         checksums of build artifacts
//   <dir>/stamponomy.sqlite  (optional, --sqlite) indexed SQLite + FTS5 database
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { canonicalStringify, canonicalize } from "./lib/json.ts";
import { ROOT, TYPE_DIRS, listJsonFiles } from "./lib/fs.ts";
import type {
  AssetItem,
  BuildManifest,
  BuildRecord,
  PackageRecord,
  StatsJson,
} from "./lib/types.ts";

const OPTIONAL_ITEM_KEYS = [
  "resource_type",
  "name",
  "emotion",
  "intent",
  "tags",
  "has_text",
  "text_ja",
  "motif",
  "style",
  "description",
  "provenance",
  "review",
  "contributors",
  "updated_at",
] as const;

function usage(): void {
  console.log(
    [
      "Usage: node scripts/build.ts [options]",
      "",
      "  --out <dir>       Output directory (default: dist)",
      "  --include-draft   Include items with review.status \"draft\"",
      "  --write-stats     Refresh root stats.json",
      "  --sqlite          Also generate stamponomy.sqlite with FTS5 index",
      "  -h, --help        Show this help message",
    ].join("\n")
  );
}

function numCompare(a: string, b: string): number {
  const an = /^\d+$/.test(a) ? BigInt(a) : null;
  const bn = /^\d+$/.test(b) ? BigInt(b) : null;
  if (an !== null && bn !== null) return an < bn ? -1 : an > bn ? 1 : 0;
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildItemRecord(pkg: PackageRecord, item: AssetItem): BuildRecord {
  const record: BuildRecord = {
    asset_type: pkg.type,
    package_id: pkg.package_id,
    package_status: pkg.status,
    ...(pkg.context ? { package_context: pkg.context } : {}),
    asset_id: item.id,
  };
  const target = record as unknown as Record<string, unknown>;
  const source = item as unknown as Record<string, unknown>;
  for (const key of OPTIONAL_ITEM_KEYS) {
    if (source[key] !== undefined) {
      target[key] = source[key];
    }
  }
  return record;
}

interface SqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): { run(...params: unknown[]): unknown };
  close(): void;
}

async function writeSqliteIndex(sqlitePath: string, records: readonly BuildRecord[]): Promise<string> {
  const sqliteModule = (await import("node:sqlite" as string)) as {
    DatabaseSync: new (location: string) => SqliteDbLike;
  };
  rmSync(sqlitePath, { force: true });
  const db = new sqliteModule.DatabaseSync(sqlitePath);
  let tokenizer = "trigram";
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      PRAGMA temp_store = MEMORY;

      CREATE TABLE assets (
        asset_type TEXT NOT NULL,
        package_id TEXT NOT NULL,
        package_status TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        resource_type TEXT,
        name_ja TEXT NOT NULL,
        name_en TEXT,
        description_ja TEXT NOT NULL,
        description_en TEXT,
        emotion_json TEXT NOT NULL,
        intent_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        tags_text TEXT NOT NULL,
        motif_json TEXT NOT NULL,
        style_json TEXT NOT NULL,
        has_text INTEGER,
        text_ja TEXT,
        review_status TEXT NOT NULL,
        package_context_json TEXT,
        raw_json TEXT NOT NULL,
        PRIMARY KEY (asset_type, package_id, asset_id)
      );

      CREATE INDEX idx_assets_pkg ON assets(package_id);
      CREATE INDEX idx_assets_id ON assets(asset_id);
      CREATE INDEX idx_assets_review ON assets(review_status);
      CREATE INDEX idx_assets_type ON assets(asset_type);
    `);

    try {
      db.exec(`
        CREATE VIRTUAL TABLE assets_fts USING fts5(
          name_ja,
          name_en,
          description_ja,
          description_en,
          tags_text,
          text_ja,
          content='assets',
          content_rowid='rowid',
          tokenize='trigram'
        );
      `);
    } catch {
      tokenizer = "unicode61";
      db.exec(`
        CREATE VIRTUAL TABLE assets_fts USING fts5(
          name_ja,
          name_en,
          description_ja,
          description_en,
          tags_text,
          text_ja,
          content='assets',
          content_rowid='rowid',
          tokenize='unicode61'
        );
      `);
    }

    db.exec(`
      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const insertAsset = db.prepare(`
      INSERT INTO assets (
        asset_type, package_id, package_status, asset_id, resource_type,
        name_ja, name_en, description_ja, description_en,
        emotion_json, intent_json, tags_json, tags_text,
        motif_json, style_json, has_text, text_ja,
        review_status, package_context_json, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec("BEGIN");
    for (const r of records) {
      const canonical = canonicalize(r);
      const tags = r.tags ?? [];
      insertAsset.run(
        r.asset_type,
        r.package_id,
        r.package_status,
        r.asset_id,
        r.resource_type ?? null,
        r.name?.ja ?? "",
        r.name?.en ?? null,
        r.description?.ja ?? "",
        r.description?.en ?? null,
        JSON.stringify(r.emotion ?? []),
        JSON.stringify(r.intent ?? []),
        JSON.stringify(tags),
        tags.join(" "),
        JSON.stringify(r.motif ?? []),
        JSON.stringify(r.style ?? []),
        r.has_text === undefined ? null : r.has_text ? 1 : 0,
        r.text_ja ?? null,
        r.review?.status ?? "unknown",
        r.package_context ? JSON.stringify(r.package_context) : null,
        JSON.stringify(canonical)
      );
    }
    db.exec("INSERT INTO assets_fts(assets_fts) VALUES('rebuild')");
    db.prepare("INSERT INTO meta(key, value) VALUES (?, ?)").run("tokenizer", tokenizer);
    db.prepare("INSERT INTO meta(key, value) VALUES (?, ?)").run("schema_version", "1");
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  return tokenizer;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    usage();
    return;
  }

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
  const writeSqlite = argv.includes("--sqlite");

  const records: BuildRecord[] = [];
  const packageStatus: Record<string, number> = { active: 0, retired: 0 };
  const allByType: Record<string, number> = { sticker: 0, emoji: 0 };
  const allByReview: Record<string, number> = { draft: 0, reviewed: 0 };
  let packages = 0;
  let draftsExcluded = 0;
  let contextPackages = 0;
  let motifItems = 0;
  let styleItems = 0;
  let hasTextItems = 0;
  let enItems = 0;

  for (const typeDir of TYPE_DIRS) {
    for (const rel of listJsonFiles(path.join(ROOT, "data", typeDir))) {
      const pkg = JSON.parse(
        readFileSync(path.join(ROOT, "data", typeDir, rel), "utf8")
      ) as PackageRecord;
      packages++;
      if (pkg.context) contextPackages++;
      packageStatus[pkg.status] = (packageStatus[pkg.status] ?? 0) + 1;
      for (const item of pkg.items) {
        allByType[pkg.type] = (allByType[pkg.type] ?? 0) + 1;
        if (item.motif && item.motif.length > 0) motifItems++;
        if (item.style && item.style.length > 0) styleItems++;
        if (item.has_text !== undefined) hasTextItems++;
        if (item.name?.en && item.description?.en) enItems++;
        const revStatus = item.review?.status ?? "unknown";
        allByReview[revStatus] = (allByReview[revStatus] ?? 0) + 1;
        if (!includeDraft && revStatus !== "reviewed") {
          draftsExcluded++;
          continue;
        }
        records.push(buildItemRecord(pkg, item));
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
    const reviewStatus = r.review?.status ?? "unknown";
    byReview[reviewStatus] = (byReview[reviewStatus] ?? 0) + 1;
  }

  const manifest: BuildManifest = {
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

  const sums: string[] = [];
  const jsonlSha = createHash("sha256").update(jsonl, "utf8").digest("hex");
  sums.push(`${jsonlSha}  stamponomy.jsonl`);

  if (writeSqlite) {
    const sqlitePath = path.join(outDir, "stamponomy.sqlite");
    const tokenizer = await writeSqliteIndex(sqlitePath, records);
    const sqliteSha = createHash("sha256").update(readFileSync(sqlitePath)).digest("hex");
    sums.push(`${sqliteSha}  stamponomy.sqlite`);
    console.log(`Built SQLite FTS5 index (${tokenizer}) at ${path.relative(ROOT, sqlitePath)}`);
  }

  writeFileSync(path.join(outDir, "SHA256SUMS"), sums.join("\n") + "\n", "utf8");

  if (writeStats) {
    const totalRecords = (allByType.sticker ?? 0) + (allByType.emoji ?? 0);
    const reviewedCount = allByReview.reviewed ?? 0;
    const draftCount = allByReview.draft ?? 0;
    const targetPackages = 10000;
    const lineCatalogEstimate = 15000000;
    const round1 = (n: number): number => Math.round(n * 10) / 10;
    const round4 = (n: number): number => Math.round(n * 10000) / 10000;
    const pct1 = (part: number, whole: number): number => (whole > 0 ? round1((part / whole) * 100) : 0);

    const targetPct = pct1(packages, targetPackages);
    const catalogPct = round4((packages / lineCatalogEstimate) * 100);
    const updatedAt = new Date().toISOString().slice(0, 10);

    const stats: StatsJson = {
      schema_version: 1,
      packages,
      records: totalRecords,
      stickers: allByType.sticker ?? 0,
      emojis: allByType.emoji ?? 0,
      reviewed: reviewedCount,
      draft: draftCount,
      coverage: {
        target_packages: targetPackages,
        target_pct: targetPct,
        target_display: `${targetPct.toFixed(1)}% (${packages.toLocaleString("en-US")} / ${targetPackages.toLocaleString("en-US")})`,
        line_catalog_estimate_packages: lineCatalogEstimate,
        line_catalog_pct: catalogPct,
        line_catalog_display: `${catalogPct.toFixed(4)}% (est. 15M)`,
      },
      enrichment: {
        context_packages: contextPackages,
        context_pct: pct1(contextPackages, packages),
        motif_items: motifItems,
        motif_pct: pct1(motifItems, totalRecords),
        style_items: styleItems,
        style_pct: pct1(styleItems, totalRecords),
        has_text_items: hasTextItems,
        has_text_pct: pct1(hasTextItems, totalRecords),
        en_items: enItems,
        en_pct: pct1(enItems, totalRecords),
        reviewed_pct: pct1(reviewedCount, totalRecords),
      },
      updated_at: updatedAt,
    };
    writeFileSync(path.join(ROOT, "stats.json"), canonicalStringify(stats), "utf8");
    console.log(`Updated stats.json (${stats.records} total records from ${stats.packages} packages, target ${targetPct.toFixed(1)}%)`);

    const readmePath = path.join(ROOT, "README.md");
    if (existsSync(readmePath)) {
      const readme = readFileSync(readmePath, "utf8");
      const startMarker = "<!-- COVERAGE:START -->";
      const endMarker = "<!-- COVERAGE:END -->";
      const startIdx = readme.indexOf(startMarker);
      const endIdx = readme.indexOf(endMarker);
      if (startIdx >= 0 && endIdx > startIdx) {
        const bar = (pct: number): string => {
          const filled = Math.max(0, Math.min(20, Math.round((pct / 100) * 20)));
          return "█".repeat(filled) + "░".repeat(20 - filled);
        };
        const block = [
          startMarker,
          `> 最終集計日: **${updatedAt}**（\`npm run build:sqlite\` で自動更新）`,
          "",
          "| 指標 | 進捗バー | 現在値 / 基準 | 網羅率 |",
          "| :--- | :--- | ---: | ---: |",
          `| **主要マイルストーン（日本語 10,000 パッケージ目標）** | \`${bar(targetPct)}\` | ${packages.toLocaleString("en-US")} / ${targetPackages.toLocaleString("en-US")} pkg | **${targetPct.toFixed(1)}%** |`,
          `| **LINE ストア全体推定（プレミアム対象 1,500 万種基準）** | \`${bar(catalogPct)}\` | ${packages.toLocaleString("en-US")} / 15,000,000 pkg | **${catalogPct.toFixed(4)}%** |`,
          `| パッケージ文脈（\`context\`） | \`${bar(stats.enrichment.context_pct)}\` | ${contextPackages.toLocaleString("en-US")} / ${packages.toLocaleString("en-US")} pkg | ${stats.enrichment.context_pct.toFixed(1)}% |`,
          `| モチーフ属性（\`motif\`） | \`${bar(stats.enrichment.motif_pct)}\` | ${motifItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.motif_pct.toFixed(1)}% |`,
          `| スタイル属性（\`style\`） | \`${bar(stats.enrichment.style_pct)}\` | ${styleItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.style_pct.toFixed(1)}% |`,
          `| 文字抽出（\`has_text\` / \`text_ja\`） | \`${bar(stats.enrichment.has_text_pct)}\` | ${hasTextItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.has_text_pct.toFixed(1)}% |`,
          `| 目視レビュー済み（\`reviewed\`） | \`${bar(stats.enrichment.reviewed_pct)}\` | ${reviewedCount.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.reviewed_pct.toFixed(1)}% |`,
          `| 英語翻訳（\`en\`） | \`${bar(stats.enrichment.en_pct)}\` | ${enItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.en_pct.toFixed(1)}% |`,
          endMarker,
        ].join("\n");
        const updatedReadme =
          readme.slice(0, startIdx) + block + readme.slice(endIdx + endMarker.length);
        writeFileSync(readmePath, updatedReadme, "utf8");
        console.log("Updated README.md coverage section");
      }
    }
  }

  console.log(
    `Built ${records.length} record(s) from ${packages} package(s)` +
      (draftsExcluded ? ` (${draftsExcluded} draft item(s) excluded)` : "") +
      ` into ${path.relative(ROOT, outDir) || "."}`
  );
}

await main();
