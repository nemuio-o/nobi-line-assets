// Fast query and recommendation engine over Stamponomy artifacts.
// Uses Node 24+ built-in `node:sqlite` (FTS5) when stamponomy.sqlite is present
// (supporting both normalized schema v2 and legacy v1), and transparently falls
// back to streaming stamponomy.jsonl(.zst) scanning otherwise.
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { createZstdDecompress } from "node:zlib";
import { ROOT } from "./fs.ts";
import type {
  AssetType,
  BuildRecord,
  Emotion,
  Intent,
  PackageContextMeta,
  PackageStatus,
  Provenance,
  ResourceType,
  Review,
  ReviewStatus,
} from "./types.ts";

export interface SearchOptions {
  query?: string;
  emotion?: string;
  intent?: string;
  motif?: string;
  style?: string;
  assetType?: AssetType;
  hasText?: boolean;
  reviewStatus?: ReviewStatus;
  limit?: number;
}

export interface RecommendOptions {
  message: string;
  emotion?: string;
  intent?: string;
  assetType?: AssetType;
  limit?: number;
}

export interface RecommendedAsset {
  score: number;
  reasons: string[];
  asset: BuildRecord;
}

export interface DatasetStats {
  backend: "sqlite" | "jsonl";
  source: string;
  total_records: number;
  total_packages: number;
  by_type: Record<string, number>;
  by_review_status: Record<string, number>;
}

interface SqliteStmt {
  all(...params: unknown[]): Array<Record<string, unknown>>;
  get(...params: unknown[]): Record<string, unknown> | undefined;
}

interface SqliteDb {
  prepare(sql: string): SqliteStmt;
  close(): void;
}

const EMOTION_HINTS: Record<string, readonly string[]> = {
  joy: ["嬉しい", "うれしい", "楽しい", "たのしい", "最高", "やった", "笑", "happy", "glad"],
  gratitude: ["ありがとう", "感謝", "助かる", "たすかる", "サンキュー", "thanks", "thx"],
  love: ["好き", "すき", "大好き", "愛", "かわいい", "可愛い", "ハート", "love"],
  sadness: ["悲しい", "かなしい", "泣", "さみしい", "寂しい", "つらい", "辛い", "sad"],
  anger: ["怒", "むかつく", "イライラ", "許さない", "ぷんぷん", "angry"],
  surprise: ["びっくり", "驚", "まじ", "マジ", "えっ", "うそ", "wow", "surprise"],
  confusion: ["困", "迷", "わからない", "謎", "はてな", "えー", "うーん"],
  tired: ["疲れ", "つかれ", "眠い", "ねむい", "おやすみ", "だるい", "しんどい"],
  calm: ["落ち着", "のんびり", "まったり", "ほっと", "安心"],
  excitement: ["わくわく", "楽しみ", "ヤッター", "テンション", "応援", "ファイト"],
};

const INTENT_HINTS: Record<string, readonly string[]> = {
  greeting: ["おはよう", "こんにちは", "こんばんは", "ハロー", "やあ", "よろしく", "hello", "hi"],
  farewell: ["バイバイ", "またね", "おやすみ", "お疲れ", "おつかれ", "さよなら", "bye"],
  thanks: ["ありがとう", "感謝", "あざす", "助かり", "thanks"],
  apology: ["ごめん", "すみません", "申し訳", "ごめんなさい", "すまん", "sorry"],
  ok: ["了解", "りょうかい", "おけ", "OK", "オッケー", "わかった", "承知", "はい"],
  no: ["無理", "だめ", "ダメ", "いや", "no", "むり"],
  celebrate: ["おめでとう", "祝", "誕生日", "合格", "congrats"],
  encourage: ["頑張", "がんば", "ファイト", "応援", "いける", "ドンマイ"],
  comfort: ["大丈夫", "だいじょうぶ", "よしよし", "無理しないで", "お大事に"],
  question: ["？", "?", "どう", "いつ", "どこ", "なに", "何"],
};

const V2_SELECT = `
  SELECT
    i.asset_type, i.package_id, p.package_status, p.package_context_json,
    i.asset_id, i.resource_type,
    i.name_ja, i.name_en, i.description_ja, i.description_en,
    i.emotion_json, i.intent_json, i.tags_json, i.motif_json, i.style_json,
    i.has_text, i.text_ja, i.provenance_json, i.review_json,
    i.contributors_json, i.updated_at
`;

function rowToBuildRecordV2(row: Record<string, unknown>): BuildRecord {
  const rec: BuildRecord = {
    asset_type: String(row.asset_type) as AssetType,
    package_id: String(row.package_id),
    package_status: String(row.package_status) as PackageStatus,
    asset_id: String(row.asset_id),
  };
  if (typeof row.package_context_json === "string" && row.package_context_json) {
    rec.package_context = JSON.parse(row.package_context_json) as PackageContextMeta;
  }
  if (typeof row.resource_type === "string" && row.resource_type) {
    rec.resource_type = row.resource_type as ResourceType;
  }
  const nameJa = typeof row.name_ja === "string" ? row.name_ja : "";
  const nameEn = typeof row.name_en === "string" && row.name_en ? row.name_en : undefined;
  rec.name = nameEn ? { ja: nameJa, en: nameEn } : { ja: nameJa };

  const descJa = typeof row.description_ja === "string" ? row.description_ja : "";
  const descEn =
    typeof row.description_en === "string" && row.description_en ? row.description_en : undefined;
  rec.description = descEn ? { ja: descJa, en: descEn } : { ja: descJa };

  if (typeof row.emotion_json === "string" && row.emotion_json) {
    const emotion = JSON.parse(row.emotion_json) as Emotion[];
    if (emotion.length > 0) rec.emotion = emotion;
  }
  if (typeof row.intent_json === "string" && row.intent_json) {
    const intent = JSON.parse(row.intent_json) as Intent[];
    if (intent.length > 0) rec.intent = intent;
  }
  if (typeof row.tags_json === "string" && row.tags_json) {
    const tags = JSON.parse(row.tags_json) as string[];
    if (tags.length > 0) rec.tags = tags;
  }
  if (typeof row.motif_json === "string" && row.motif_json) {
    const motif = JSON.parse(row.motif_json) as string[];
    if (motif.length > 0) rec.motif = motif;
  }
  if (typeof row.style_json === "string" && row.style_json) {
    const style = JSON.parse(row.style_json) as string[];
    if (style.length > 0) rec.style = style;
  }
  if (row.has_text !== null && row.has_text !== undefined) {
    rec.has_text = Number(row.has_text) === 1;
  }
  if (typeof row.text_ja === "string" && row.text_ja) {
    rec.text_ja = row.text_ja;
  }
  if (typeof row.provenance_json === "string" && row.provenance_json) {
    rec.provenance = JSON.parse(row.provenance_json) as Provenance;
  }
  if (typeof row.review_json === "string" && row.review_json) {
    rec.review = JSON.parse(row.review_json) as Review;
  }
  if (typeof row.contributors_json === "string" && row.contributors_json) {
    const contributors = JSON.parse(row.contributors_json) as string[];
    if (contributors.length > 0) rec.contributors = contributors;
  }
  if (typeof row.updated_at === "string" && row.updated_at) {
    rec.updated_at = row.updated_at;
  }
  return rec;
}

function sanitizeFtsQuery(raw: string): string {
  const cleaned = raw.replace(/["'`*():^~\\]/g, " ").trim();
  if (!cleaned) return "";
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  return tokens.map((t) => `"${t}"`).join(" AND ");
}

function inferHints(text: string): { emotions: string[]; intents: string[] } {
  const lower = text.toLowerCase();
  const emotions: string[] = [];
  const intents: string[] = [];
  for (const [emo, words] of Object.entries(EMOTION_HINTS)) {
    if (words.some((w) => lower.includes(w.toLowerCase()))) emotions.push(emo);
  }
  for (const [intent, words] of Object.entries(INTENT_HINTS)) {
    if (words.some((w) => lower.includes(w.toLowerCase()))) intents.push(intent);
  }
  return { emotions, intents };
}

export class AssetIndex {
  private readonly backend: "sqlite" | "jsonl";
  private readonly sourcePath: string;
  private readonly db: SqliteDb | null;
  private readonly schemaVersion: 1 | 2;
  private readonly records: BuildRecord[];

  private constructor(
    backend: "sqlite" | "jsonl",
    sourcePath: string,
    db: SqliteDb | null,
    schemaVersion: 1 | 2,
    records: BuildRecord[]
  ) {
    this.backend = backend;
    this.sourcePath = sourcePath;
    this.db = db;
    this.schemaVersion = schemaVersion;
    this.records = records;
  }

  static async open(explicitPath?: string): Promise<AssetIndex> {
    const envPath = explicitPath ?? process.env.STAMPONOMY_DB;
    const defaultSqlite = path.join(ROOT, "dist", "stamponomy.sqlite");
    const defaultJsonl = path.join(ROOT, "dist", "stamponomy.jsonl");
    const defaultJsonlZst = path.join(ROOT, "dist", "stamponomy.jsonl.zst");

    const candidate = envPath
      ? path.resolve(ROOT, envPath)
      : existsSync(defaultSqlite)
        ? defaultSqlite
        : existsSync(defaultJsonl)
          ? defaultJsonl
          : defaultJsonlZst;

    if (!existsSync(candidate)) {
      throw new Error(
        `Index file not found: ${candidate}. Run \`node scripts/build.ts --include-draft --sqlite\` first.`
      );
    }

    if (candidate.endsWith(".sqlite") || candidate.endsWith(".db")) {
      const sqliteModule = (await import("node:sqlite" as string)) as {
        DatabaseSync: new (
          location: string,
          options?: { open?: boolean; readOnly?: boolean }
        ) => SqliteDb;
      };
      const db = new sqliteModule.DatabaseSync(candidate, { readOnly: true });
      let version: 1 | 2 = 1;
      try {
        const metaRow = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
        if (metaRow && String(metaRow.value) === "2") version = 2;
      } catch {
        version = 1;
      }
      return new AssetIndex("sqlite", candidate, db, version, []);
    }

    const records: BuildRecord[] = [];
    const fileStream = createReadStream(candidate);
    const input = candidate.endsWith(".zst")
      ? fileStream.pipe(createZstdDecompress())
      : fileStream;
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      records.push(JSON.parse(trimmed) as BuildRecord);
    }
    return new AssetIndex("jsonl", candidate, null, 1, records);
  }

  close(): void {
    this.db?.close();
  }

  lookupAsset(packageId: string, assetId: string, assetType?: AssetType): BuildRecord | null {
    if (this.db) {
      if (this.schemaVersion === 2) {
        const sql = assetType
          ? `${V2_SELECT} FROM items i JOIN packages p ON p.asset_type = i.asset_type AND p.package_id = i.package_id WHERE i.asset_type = ? AND i.package_id = ? AND i.asset_id = ? LIMIT 1`
          : `${V2_SELECT} FROM items i JOIN packages p ON p.asset_type = i.asset_type AND p.package_id = i.package_id WHERE i.package_id = ? AND i.asset_id = ? LIMIT 1`;
        const row = assetType
          ? this.db.prepare(sql).get(assetType, packageId, assetId)
          : this.db.prepare(sql).get(packageId, assetId);
        return row ? rowToBuildRecordV2(row) : null;
      }
      const row = assetType
        ? this.db
            .prepare(
              "SELECT raw_json FROM assets WHERE asset_type = ? AND package_id = ? AND asset_id = ? LIMIT 1"
            )
            .get(assetType, packageId, assetId)
        : this.db
            .prepare("SELECT raw_json FROM assets WHERE package_id = ? AND asset_id = ? LIMIT 1")
            .get(packageId, assetId);
      return row && typeof row.raw_json === "string"
        ? (JSON.parse(row.raw_json) as BuildRecord)
        : null;
    }
    return (
      this.records.find(
        (r) =>
          r.package_id === packageId &&
          r.asset_id === assetId &&
          (assetType === undefined || r.asset_type === assetType)
      ) ?? null
    );
  }

  getPackage(packageId: string, assetType?: AssetType): BuildRecord[] {
    if (this.db) {
      if (this.schemaVersion === 2) {
        const sql = assetType
          ? `${V2_SELECT} FROM items i JOIN packages p ON p.asset_type = i.asset_type AND p.package_id = i.package_id WHERE i.asset_type = ? AND i.package_id = ?`
          : `${V2_SELECT} FROM items i JOIN packages p ON p.asset_type = i.asset_type AND p.package_id = i.package_id WHERE i.package_id = ?`;
        const rows = assetType
          ? this.db.prepare(sql).all(assetType, packageId)
          : this.db.prepare(sql).all(packageId);
        return rows.map(rowToBuildRecordV2);
      }
      const rows = assetType
        ? this.db
            .prepare("SELECT raw_json FROM assets WHERE asset_type = ? AND package_id = ?")
            .all(assetType, packageId)
        : this.db.prepare("SELECT raw_json FROM assets WHERE package_id = ?").all(packageId);
      return rows
        .map((r) => (typeof r.raw_json === "string" ? (JSON.parse(r.raw_json) as BuildRecord) : null))
        .filter((r): r is BuildRecord => r !== null);
    }
    return this.records.filter(
      (r) => r.package_id === packageId && (assetType === undefined || r.asset_type === assetType)
    );
  }

  searchAssets(opts: SearchOptions = {}): BuildRecord[] {
    const limit = Math.max(1, Math.min(opts.limit ?? 20, 100));
    const queryText = opts.query?.trim() ?? "";

    if (this.db) {
      const alias = this.schemaVersion === 2 ? "i" : "a";
      const where: string[] = [];
      const params: unknown[] = [];

      if (opts.assetType) {
        where.push(`${alias}.asset_type = ?`);
        params.push(opts.assetType);
      }
      if (opts.reviewStatus) {
        where.push(`${alias}.review_status = ?`);
        params.push(opts.reviewStatus);
      }
      if (opts.hasText !== undefined) {
        where.push(`${alias}.has_text = ?`);
        params.push(opts.hasText ? 1 : 0);
      }
      if (opts.emotion) {
        where.push(`${alias}.emotion_json LIKE ?`);
        params.push(`%"${opts.emotion}"%`);
      }
      if (opts.intent) {
        where.push(`${alias}.intent_json LIKE ?`);
        params.push(`%"${opts.intent}"%`);
      }
      if (opts.motif) {
        where.push(`${alias}.motif_json LIKE ?`);
        params.push(`%"${opts.motif}"%`);
      }
      if (opts.style) {
        where.push(`${alias}.style_json LIKE ?`);
        params.push(`%"${opts.style}"%`);
      }

      if (queryText.length >= 3) {
        const ftsQuery = sanitizeFtsQuery(queryText);
        if (ftsQuery) {
          const sql =
            this.schemaVersion === 2
              ? `
                ${V2_SELECT}
                FROM items_fts f
                JOIN items i ON i.rowid = f.rowid
                JOIN packages p ON p.asset_type = i.asset_type AND p.package_id = i.package_id
                WHERE items_fts MATCH ?
                ${where.length ? "AND " + where.join(" AND ") : ""}
                ORDER BY bm25(items_fts)
                LIMIT ?
              `
              : `
                SELECT a.raw_json
                FROM assets_fts f
                JOIN assets a ON a.rowid = f.rowid
                WHERE assets_fts MATCH ?
                ${where.length ? "AND " + where.join(" AND ") : ""}
                ORDER BY bm25(assets_fts)
                LIMIT ?
              `;
          try {
            const rows = this.db.prepare(sql).all(ftsQuery, ...params, limit);
            if (rows.length > 0) {
              return this.schemaVersion === 2
                ? rows.map(rowToBuildRecordV2)
                : rows.map((r) => JSON.parse(String(r.raw_json)) as BuildRecord);
            }
          } catch {
            // Fall through to LIKE query below
          }
        }
      }

      if (queryText.length > 0) {
        const like = `%${queryText}%`;
        where.push(
          `(${alias}.name_ja LIKE ? OR ${alias}.description_ja LIKE ? OR ${alias}.tags_text LIKE ? OR COALESCE(${alias}.text_ja, '') LIKE ? OR COALESCE(${alias}.name_en, '') LIKE ? OR COALESCE(${alias}.description_en, '') LIKE ?)`
        );
        params.push(like, like, like, like, like, like);
      }

      const sql =
        this.schemaVersion === 2
          ? `
            ${V2_SELECT}
            FROM items i
            JOIN packages p ON p.asset_type = i.asset_type AND p.package_id = i.package_id
            ${where.length ? "WHERE " + where.join(" AND ") : ""}
            LIMIT ?
          `
          : `
            SELECT a.raw_json
            FROM assets a
            ${where.length ? "WHERE " + where.join(" AND ") : ""}
            LIMIT ?
          `;
      const rows = this.db.prepare(sql).all(...params, limit);
      return this.schemaVersion === 2
        ? rows.map(rowToBuildRecordV2)
        : rows.map((r) => JSON.parse(String(r.raw_json)) as BuildRecord);
    }

    const q = queryText.toLowerCase();
    const out: BuildRecord[] = [];
    for (const r of this.records) {
      if (opts.assetType && r.asset_type !== opts.assetType) continue;
      if (opts.reviewStatus && r.review?.status !== opts.reviewStatus) continue;
      if (opts.hasText !== undefined && r.has_text !== opts.hasText) continue;
      if (opts.emotion && !r.emotion?.includes(opts.emotion as never)) continue;
      if (opts.intent && !r.intent?.includes(opts.intent as never)) continue;
      if (opts.motif && !r.motif?.includes(opts.motif)) continue;
      if (opts.style && !r.style?.includes(opts.style)) continue;
      if (q) {
        const hay = [
          r.name?.ja ?? "",
          r.name?.en ?? "",
          r.description?.ja ?? "",
          r.description?.en ?? "",
          ...(r.tags ?? []),
          r.text_ja ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }

  recommendAssets(opts: RecommendOptions): RecommendedAsset[] {
    const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
    const inferred = inferHints(opts.message);
    const emotions = opts.emotion ? [opts.emotion] : inferred.emotions;
    const intents = opts.intent ? [opts.intent] : inferred.intents;

    const candidates = new Map<string, RecommendedAsset>();
    const addCandidate = (asset: BuildRecord, scoreDelta: number, reason: string): void => {
      const key = `${asset.asset_type}:${asset.package_id}:${asset.asset_id}`;
      const existing = candidates.get(key);
      if (existing) {
        existing.score += scoreDelta;
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      } else {
        candidates.set(key, { score: scoreDelta, reasons: [reason], asset });
      }
    };

    const keywords = opts.message
      .split(/[\s、。！？!?,.]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 4);

    for (const kw of keywords) {
      for (const a of this.searchAssets({ query: kw, assetType: opts.assetType, limit: 30 })) {
        addCandidate(a, 3, `keyword:${kw}`);
      }
    }

    for (const emo of emotions) {
      for (const a of this.searchAssets({ emotion: emo, assetType: opts.assetType, limit: 40 })) {
        addCandidate(a, 2, `emotion:${emo}`);
      }
    }

    for (const intent of intents) {
      for (const a of this.searchAssets({ intent, assetType: opts.assetType, limit: 40 })) {
        addCandidate(a, 2.5, `intent:${intent}`);
      }
    }

    for (const entry of candidates.values()) {
      for (const emo of emotions) {
        if (entry.asset.emotion?.includes(emo as never)) {
          entry.score += 1.5;
          if (!entry.reasons.includes(`emotion:${emo}`)) entry.reasons.push(`emotion:${emo}`);
        }
      }
      for (const intent of intents) {
        if (entry.asset.intent?.includes(intent as never)) {
          entry.score += 2;
          if (!entry.reasons.includes(`intent:${intent}`)) entry.reasons.push(`intent:${intent}`);
        }
      }
      if (entry.asset.review?.status === "reviewed") entry.score += 0.5;
    }

    return [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }

  getDatasetStats(): DatasetStats {
    if (this.db) {
      const table = this.schemaVersion === 2 ? "items" : "assets";
      const totalRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get();
      const pkgRow =
        this.schemaVersion === 2
          ? this.db.prepare("SELECT COUNT(*) AS cnt FROM packages").get()
          : this.db.prepare("SELECT COUNT(DISTINCT package_id) AS cnt FROM assets").get();
      const typeRows = this.db
        .prepare(`SELECT asset_type, COUNT(*) AS cnt FROM ${table} GROUP BY asset_type`)
        .all();
      const revRows = this.db
        .prepare(`SELECT review_status, COUNT(*) AS cnt FROM ${table} GROUP BY review_status`)
        .all();

      const byType: Record<string, number> = {};
      for (const row of typeRows) byType[String(row.asset_type)] = Number(row.cnt ?? 0);
      const byReview: Record<string, number> = {};
      for (const row of revRows) byReview[String(row.review_status)] = Number(row.cnt ?? 0);

      return {
        backend: "sqlite",
        source: this.sourcePath,
        total_records: Number(totalRow?.cnt ?? 0),
        total_packages: Number(pkgRow?.cnt ?? 0),
        by_type: byType,
        by_review_status: byReview,
      };
    }

    const pkgs = new Set<string>();
    const byType: Record<string, number> = {};
    const byReview: Record<string, number> = {};
    for (const r of this.records) {
      pkgs.add(`${r.asset_type}:${r.package_id}`);
      byType[r.asset_type] = (byType[r.asset_type] ?? 0) + 1;
      const st = r.review?.status ?? "unknown";
      byReview[st] = (byReview[st] ?? 0) + 1;
    }
    return {
      backend: "jsonl",
      source: this.sourcePath,
      total_records: this.records.length,
      total_packages: pkgs.size,
      by_type: byType,
      by_review_status: byReview,
    };
  }
}
