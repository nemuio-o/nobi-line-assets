#!/usr/bin/env node
// Streaming builder for Stamponomy distribution artifacts (scales to 5M+ records
// without hitting V8's 512 MiB string length limit).
//
//   node scripts/build.ts [--out <dir>] [--include-draft] [--write-stats] [--sqlite] [--zstd] [--incremental]
//
// Output:
//   <dir>/stamponomy.jsonl       streaming canonical JSONL (1 item per line)
//   <dir>/stamponomy.jsonl.zst   (with --zstd) Zstd-compressed JSONL (Node 24 built-in)
//   <dir>/stamponomy.sqlite      (with --sqlite) normalized v2 SQLite + FTS5 trigram index
//   <dir>/stamponomy.sqlite.zst  (with --sqlite --zstd) Zstd-compressed SQLite index
//   <dir>/manifest.json          counts and provenance of the build
//   <dir>/SHA256SUMS             checksums of build artifacts
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { constants as zlibConstants, createZstdCompress } from "node:zlib";
import { canonicalLine, canonicalStringify } from "./lib/json.ts";
import { ROOT, discoverPackageEntries, numCompare } from "./lib/fs.ts";
import { readEntryPackages } from "./lib/store.ts";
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
      "  --write-stats     Refresh root stats.json and README.md coverage block",
      "  --sqlite          Also generate normalized v2 stamponomy.sqlite with FTS5 index",
      "  --zstd            Also generate .zst compressed copies (Node 24 built-in Zstd)",
      "  --incremental     Incrementally upsert into existing v2 stamponomy.sqlite if present",
      "  -h, --help        Show this help message",
    ].join("\n")
  );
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

interface SqliteStmtLike {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined;
}

interface SqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStmtLike;
  close(): void;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

async function compressFileZstd(srcPath: string, dstPath: string): Promise<void> {
  await pipeline(
    createReadStream(srcPath),
    createZstdCompress({
      params: {
        [zlibConstants.ZSTD_c_compressionLevel]: 6,
      },
    }),
    createWriteStream(dstPath)
  );
}

function writeChunk(stream: ReturnType<typeof createWriteStream>, data: string): Promise<void> {
  if (stream.write(data, "utf8")) return Promise.resolve();
  return new Promise((resolve, reject) => {
    stream.once("drain", resolve);
    stream.once("error", reject);
  });
}

function createNormalizedSchema(db: SqliteDbLike): string {
  db.exec(`
    PRAGMA page_size = 4096;
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE packages (
      asset_type TEXT NOT NULL,
      package_id TEXT NOT NULL,
      package_status TEXT NOT NULL,
      package_context_json TEXT,
      PRIMARY KEY (asset_type, package_id)
    ) WITHOUT ROWID;

    CREATE TABLE items (
      rowid INTEGER PRIMARY KEY,
      asset_type TEXT NOT NULL,
      package_id TEXT NOT NULL,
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
      provenance_json TEXT,
      review_status TEXT NOT NULL,
      review_json TEXT,
      contributors_json TEXT,
      updated_at TEXT,
      UNIQUE (asset_type, package_id, asset_id)
    );

    CREATE INDEX idx_items_pkg ON items(package_id);
    CREATE INDEX idx_items_id ON items(asset_id);
    CREATE INDEX idx_items_review ON items(review_status);
    CREATE INDEX idx_items_type ON items(asset_type);
  `);

  // Keep detail=full for trigram tokenizer: SQLite FTS5 prohibits 4+ char MATCH
  // queries when trigram is combined with detail=column or detail=none.
  let tokenizer = "trigram";
  try {
    db.exec(`
      CREATE VIRTUAL TABLE items_fts USING fts5(
        name_ja,
        name_en,
        description_ja,
        description_en,
        tags_text,
        text_ja,
        content='items',
        content_rowid='rowid',
        tokenize='trigram'
      );
    `);
  } catch {
    tokenizer = "unicode61";
    db.exec(`
      CREATE VIRTUAL TABLE items_fts USING fts5(
        name_ja,
        name_en,
        description_ja,
        description_en,
        tags_text,
        text_ja,
        content='items',
        content_rowid='rowid',
        tokenize='unicode61'
      );
    `);
  }

  db.exec(`
    CREATE TABLE meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) WITHOUT ROWID;
  `);

  return tokenizer;
}

function installFtsTriggers(db: SqliteDbLike): void {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS items_ai AFTER INSERT ON items BEGIN
      INSERT INTO items_fts(rowid, name_ja, name_en, description_ja, description_en, tags_text, text_ja)
      VALUES (new.rowid, new.name_ja, new.name_en, new.description_ja, new.description_en, new.tags_text, new.text_ja);
    END;

    CREATE TRIGGER IF NOT EXISTS items_ad AFTER DELETE ON items BEGIN
      INSERT INTO items_fts(items_fts, rowid, name_ja, name_en, description_ja, description_en, tags_text, text_ja)
      VALUES ('delete', old.rowid, old.name_ja, old.name_en, old.description_ja, old.description_en, old.tags_text, old.text_ja);
    END;

    CREATE TRIGGER IF NOT EXISTS items_au AFTER UPDATE ON items BEGIN
      INSERT INTO items_fts(items_fts, rowid, name_ja, name_en, description_ja, description_en, tags_text, text_ja)
      VALUES ('delete', old.rowid, old.name_ja, old.name_en, old.description_ja, old.description_en, old.tags_text, old.text_ja);
      INSERT INTO items_fts(rowid, name_ja, name_en, description_ja, description_en, tags_text, text_ja)
      VALUES (new.rowid, new.name_ja, new.name_en, new.description_ja, new.description_en, new.tags_text, new.text_ja);
    END;
  `);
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
  const writeZstd = argv.includes("--zstd");
  const incremental = argv.includes("--incremental");

  mkdirSync(outDir, { recursive: true });

  const jsonlPath = path.join(outDir, "stamponomy.jsonl");
  const sqlitePath = path.join(outDir, "stamponomy.sqlite");

  const entries = discoverPackageEntries(["data"]);
  entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  let db: SqliteDbLike | null = null;
  let tokenizer = "trigram";
  let isIncrementalSqlite = false;
  let upsertPackageStmt: SqliteStmtLike | null = null;
  let insertItemStmt: SqliteStmtLike | null = null;

  if (writeSqlite) {
    const sqliteModule = (await import("node:sqlite" as string)) as {
      DatabaseSync: new (location: string) => SqliteDbLike;
    };

    if (incremental && existsSync(sqlitePath)) {
      const probe = new sqliteModule.DatabaseSync(sqlitePath);
      try {
        const ver = probe.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
        const tok = probe.prepare("SELECT value FROM meta WHERE key = 'tokenizer'").get();
        if (ver && String(ver.value) === "2") {
          db = probe;
          tokenizer = tok ? String(tok.value) : "trigram";
          isIncrementalSqlite = true;
          db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY;");
          installFtsTriggers(db);
        } else {
          probe.close();
        }
      } catch {
        probe.close();
      }
    }

    if (!db) {
      rmSync(sqlitePath, { force: true });
      db = new sqliteModule.DatabaseSync(sqlitePath);
      tokenizer = createNormalizedSchema(db);
    }

    upsertPackageStmt = db.prepare(`
      INSERT INTO packages (asset_type, package_id, package_status, package_context_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(asset_type, package_id) DO UPDATE SET
        package_status = excluded.package_status,
        package_context_json = excluded.package_context_json
    `);

    // Note: External Content FTS5 does not support INSERT OR REPLACE; use ON CONFLICT DO UPDATE
    // so incremental triggers fire AFTER UPDATE properly.
    insertItemStmt = db.prepare(`
      INSERT INTO items (
        asset_type, package_id, asset_id, resource_type,
        name_ja, name_en, description_ja, description_en,
        emotion_json, intent_json, tags_json, tags_text,
        motif_json, style_json, has_text, text_ja,
        provenance_json, review_status, review_json,
        contributors_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_type, package_id, asset_id) DO UPDATE SET
        resource_type = excluded.resource_type,
        name_ja = excluded.name_ja,
        name_en = excluded.name_en,
        description_ja = excluded.description_ja,
        description_en = excluded.description_en,
        emotion_json = excluded.emotion_json,
        intent_json = excluded.intent_json,
        tags_json = excluded.tags_json,
        tags_text = excluded.tags_text,
        motif_json = excluded.motif_json,
        style_json = excluded.style_json,
        has_text = excluded.has_text,
        text_ja = excluded.text_ja,
        provenance_json = excluded.provenance_json,
        review_status = excluded.review_status,
        review_json = excluded.review_json,
        contributors_json = excluded.contributors_json,
        updated_at = excluded.updated_at
    `);

    db.exec("BEGIN");
  }

  const jsonlStream = createWriteStream(jsonlPath, { encoding: "utf8" });
  const jsonlHash = createHash("sha256");

  const packageStatus: Record<string, number> = { active: 0, retired: 0 };
  const allByType: Record<string, number> = { sticker: 0, emoji: 0 };
  const allByReview: Record<string, number> = { draft: 0, reviewed: 0 };
  const emittedByType: Record<string, number> = {};
  const emittedByReview: Record<string, number> = {};

  let packages = 0;
  let emittedItems = 0;
  let draftsExcluded = 0;
  let contextPackages = 0;
  let motifItems = 0;
  let styleItems = 0;
  let hasTextItems = 0;
  let enItems = 0;

  try {
    for (const entry of entries) {
      const shardPackages = readEntryPackages(entry);
      shardPackages.sort((a, b) => numCompare(a.package_id, b.package_id));

      for (const pkg of shardPackages) {
        packages++;
        if (pkg.context) contextPackages++;
        packageStatus[pkg.status] = (packageStatus[pkg.status] ?? 0) + 1;

        let emittedInPkg = 0;
        const pkgContextJson = pkg.context ? JSON.stringify(pkg.context) : null;
        let wrotePkgRow = false;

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

          const record = buildItemRecord(pkg, item);
          const line = canonicalLine(record) + "\n";
          jsonlHash.update(line, "utf8");
          await writeChunk(jsonlStream, line);

          emittedItems++;
          emittedInPkg++;
          emittedByType[pkg.type] = (emittedByType[pkg.type] ?? 0) + 1;
          emittedByReview[revStatus] = (emittedByReview[revStatus] ?? 0) + 1;

          if (db && upsertPackageStmt && insertItemStmt) {
            if (!wrotePkgRow) {
              upsertPackageStmt.run(pkg.type, pkg.package_id, pkg.status, pkgContextJson);
              wrotePkgRow = true;
            }
            const tags = item.tags ?? [];
            insertItemStmt.run(
              pkg.type,
              pkg.package_id,
              item.id,
              item.resource_type ?? null,
              item.name?.ja ?? "",
              item.name?.en ?? null,
              item.description?.ja ?? "",
              item.description?.en ?? null,
              JSON.stringify(item.emotion ?? []),
              JSON.stringify(item.intent ?? []),
              JSON.stringify(tags),
              tags.join(" "),
              JSON.stringify(item.motif ?? []),
              JSON.stringify(item.style ?? []),
              item.has_text === undefined ? null : item.has_text ? 1 : 0,
              item.text_ja ?? null,
              item.provenance ? JSON.stringify(item.provenance) : null,
              revStatus,
              item.review ? JSON.stringify(item.review) : null,
              item.contributors ? JSON.stringify(item.contributors) : null,
              item.updated_at ?? null
            );
          }
        }
        void emittedInPkg;
      }
    }

    await new Promise<void>((resolve, reject) => {
      jsonlStream.end(() => resolve());
      jsonlStream.on("error", reject);
    });

    if (db) {
      if (!isIncrementalSqlite) {
        db.exec("INSERT INTO items_fts(items_fts) VALUES('rebuild')");
        installFtsTriggers(db);
      }
      db.exec("INSERT INTO items_fts(items_fts) VALUES('optimize')");
      db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)").run("tokenizer", tokenizer);
      db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)").run("schema_version", "2");
      db.exec("COMMIT");
      db.exec("VACUUM");
    }
  } finally {
    db?.close();
  }

  const manifest: BuildManifest = {
    schema_version: 1,
    source_commit: process.env.GITHUB_SHA ?? null,
    include_draft: includeDraft,
    packages,
    items: emittedItems,
    drafts_excluded: draftsExcluded,
    by_type: emittedByType,
    by_review_status: emittedByReview,
    by_package_status: packageStatus,
  };
  writeFileSync(path.join(outDir, "manifest.json"), canonicalStringify(manifest), "utf8");

  const sums: string[] = [];
  const jsonlSha = jsonlHash.digest("hex");
  sums.push(`${jsonlSha}  stamponomy.jsonl`);

  if (writeZstd) {
    const jsonlZstPath = path.join(outDir, "stamponomy.jsonl.zst");
    await compressFileZstd(jsonlPath, jsonlZstPath);
    const jsonlZstSha = await sha256File(jsonlZstPath);
    sums.push(`${jsonlZstSha}  stamponomy.jsonl.zst`);
    console.log(
      `Compressed stamponomy.jsonl.zst (${(statSync(jsonlZstPath).size / 1048576).toFixed(1)} MB)`
    );
  }

  if (writeSqlite) {
    const sqliteSha = await sha256File(sqlitePath);
    sums.push(`${sqliteSha}  stamponomy.sqlite`);
    console.log(
      `Built normalized v2 SQLite FTS5 index (${tokenizer}, ${isIncrementalSqlite ? "incremental" : "full"}) at ${path.relative(ROOT, sqlitePath)} (${(statSync(sqlitePath).size / 1048576).toFixed(1)} MB)`
    );
    if (writeZstd) {
      const sqliteZstPath = path.join(outDir, "stamponomy.sqlite.zst");
      await compressFileZstd(sqlitePath, sqliteZstPath);
      const sqliteZstSha = await sha256File(sqliteZstPath);
      sums.push(`${sqliteZstSha}  stamponomy.sqlite.zst`);
      console.log(
        `Compressed stamponomy.sqlite.zst (${(statSync(sqliteZstPath).size / 1048576).toFixed(1)} MB)`
      );
    }
  }

  writeFileSync(path.join(outDir, "SHA256SUMS"), sums.join("\n") + "\n", "utf8");

  if (writeStats) {
    const totalRecords = (allByType.sticker ?? 0) + (allByType.emoji ?? 0);
    const reviewedCount = allByReview.reviewed ?? 0;
    const draftCount = allByReview.draft ?? 0;
    const milestones = [10000, 25000, 50000, 100000, 250000, 500000, 1000000];
    const targetPackages =
      milestones.find((m) => packages < m) ?? Math.ceil((packages + 1) / 500000) * 500000;
    const recordMilestones = [1000000, 2000000, 5000000];
    const targetRecords =
      recordMilestones.find((m) => totalRecords < m) ??
      Math.ceil((totalRecords + 1) / 1000000) * 1000000;
    const lineCatalogEstimate = 15000000;
    const round1 = (n: number): number => Math.round(n * 10) / 10;
    const round4 = (n: number): number => Math.round(n * 10000) / 10000;
    const pct1 = (part: number, whole: number): number =>
      whole > 0 ? round1((part / whole) * 100) : 0;

    const targetPct = pct1(packages, targetPackages);
    const recordTargetPct = pct1(totalRecords, targetRecords);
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
    console.log(
      `Updated stats.json (${stats.records} total records from ${stats.packages} packages, target ${targetPct.toFixed(1)}%)`
    );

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
          return `[${"#".repeat(filled)}${"-".repeat(20 - filled)}]`;
        };
        const rows = [
          startMarker,
          `> 最終集計日: **${updatedAt}**（\`npm run build:sqlite\` で自動更新）`,
          "",
          "| 指標 | 進捗バー | 現在値 / 基準 | 達成率 |",
          "| :--- | :--- | ---: | ---: |",
          `| **次期マイルストーン（${targetPackages.toLocaleString("en-US")} パッケージ目標）** | \`${bar(targetPct)}\` | ${packages.toLocaleString("en-US")} / ${targetPackages.toLocaleString("en-US")} pkg | **${targetPct.toFixed(1)}%** |`,
          `| **レコード数目標（${(targetRecords / 10000).toLocaleString("en-US")} 万件）** | \`${bar(recordTargetPct)}\` | ${totalRecords.toLocaleString("en-US")} / ${targetRecords.toLocaleString("en-US")} 件 | **${recordTargetPct.toFixed(1)}%** |`,
          `| LINE ストア全体推定（1,500 万パッケージ基準） | — | ${packages.toLocaleString("en-US")} / 15M pkg | ${catalogPct.toFixed(4)}% |`,
          `| パッケージ文脈（\`context\`） | \`${bar(stats.enrichment.context_pct)}\` | ${contextPackages.toLocaleString("en-US")} / ${packages.toLocaleString("en-US")} pkg | ${stats.enrichment.context_pct.toFixed(1)}% |`,
          `| モチーフ属性（\`motif\`） | \`${bar(stats.enrichment.motif_pct)}\` | ${motifItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.motif_pct.toFixed(1)}% |`,
          `| スタイル属性（\`style\`） | \`${bar(stats.enrichment.style_pct)}\` | ${styleItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.style_pct.toFixed(1)}% |`,
          `| 文字抽出（\`has_text\` / \`text_ja\`） | \`${bar(stats.enrichment.has_text_pct)}\` | ${hasTextItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.has_text_pct.toFixed(1)}% |`,
        ];
        const pendingNotes: string[] = [];
        if (reviewedCount > 0) {
          rows.push(
            `| 目視レビュー済み（\`reviewed\`） | \`${bar(stats.enrichment.reviewed_pct)}\` | ${reviewedCount.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.reviewed_pct.toFixed(1)}% |`
          );
        } else {
          pendingNotes.push("目視レビュー済み（`reviewed`）: 0 件");
        }
        if (enItems > 0) {
          rows.push(
            `| 英語翻訳（\`en\`） | \`${bar(stats.enrichment.en_pct)}\` | ${enItems.toLocaleString("en-US")} / ${totalRecords.toLocaleString("en-US")} 件 | ${stats.enrichment.en_pct.toFixed(1)}% |`
          );
        } else {
          pendingNotes.push("英語翻訳（`en`）: 0 件");
        }
        if (pendingNotes.length > 0) {
          rows.push(
            "",
            `> 未着手・拡張枠: ${pendingNotes.join(" / ")}（現在は全件 AI 視覚解析ドラフトとして収録）`
          );
        }
        rows.push(endMarker);
        const block = rows.join("\n");
        const updatedReadme =
          readme.slice(0, startIdx) + block + readme.slice(endIdx + endMarker.length);
        writeFileSync(readmePath, updatedReadme, "utf8");
        console.log("Updated README.md coverage section");
      }
    }
  }

  console.log(
    `Built ${emittedItems} record(s) from ${packages} package(s)` +
      (draftsExcluded ? ` (${draftsExcluded} draft item(s) excluded)` : "") +
      ` into ${path.relative(ROOT, outDir) || "."}`
  );
}

await main();
