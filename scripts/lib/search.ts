// Fast query and recommendation engine over Stamponomy artifacts.
// Uses Node 24+ built-in `node:sqlite` (FTS5) when stamponomy.sqlite is present,
// and transparently falls back to in-memory stamponomy.jsonl scanning otherwise.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./fs.ts";
import type { AssetType, BuildRecord, ReviewStatus } from "./types.ts";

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
  no: ["無理", "だめ", "ダメ", "いや", "無理", "no", "むり"],
  celebrate: ["おめでとう", "祝", "誕生日", "合格", "congrats"],
  encourage: ["頑張", "がんば", "ファイト", "応援", "いける", "ドンマイ"],
  comfort: ["大丈夫", "だいじょうぶ", "よしよし", "無理しないで", "お大事に"],
  question: ["？", "?", "どう", "いつ", "どこ", "なに", "何"],
};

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
  private readonly records: BuildRecord[];

  private constructor(
    backend: "sqlite" | "jsonl",
    sourcePath: string,
    db: SqliteDb | null,
    records: BuildRecord[]
  ) {
    this.backend = backend;
    this.sourcePath = sourcePath;
    this.db = db;
    this.records = records;
  }

  static async open(explicitPath?: string): Promise<AssetIndex> {
    const envPath = explicitPath ?? process.env.STAMPONOMY_DB;
    const defaultSqlite = path.join(ROOT, "dist", "stamponomy.sqlite");
    const defaultJsonl = path.join(ROOT, "dist", "stamponomy.jsonl");

    const candidate = envPath
      ? path.resolve(ROOT, envPath)
      : existsSync(defaultSqlite)
        ? defaultSqlite
        : defaultJsonl;

    if (!existsSync(candidate)) {
      throw new Error(
        `Index file not found: ${candidate}. Run \`node scripts/build.ts --include-draft --sqlite\` first.`
      );
    }

    if (candidate.endsWith(".sqlite") || candidate.endsWith(".db")) {
      const sqliteModule = (await import("node:sqlite" as string)) as {
        DatabaseSync: new (location: string, options?: { open?: boolean; readOnly?: boolean }) => SqliteDb;
      };
      const db = new sqliteModule.DatabaseSync(candidate, { readOnly: true });
      return new AssetIndex("sqlite", candidate, db, []);
    }

    const lines = readFileSync(candidate, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const records = lines.map((l) => JSON.parse(l) as BuildRecord);
    return new AssetIndex("jsonl", candidate, null, records);
  }

  close(): void {
    this.db?.close();
  }

  lookupAsset(packageId: string, assetId: string, assetType?: AssetType): BuildRecord | null {
    if (this.db) {
      const row = assetType
        ? this.db
            .prepare(
              "SELECT raw_json FROM assets WHERE asset_type = ? AND package_id = ? AND asset_id = ? LIMIT 1"
            )
            .get(assetType, packageId, assetId)
        : this.db
            .prepare("SELECT raw_json FROM assets WHERE package_id = ? AND asset_id = ? LIMIT 1")
            .get(packageId, assetId);
      return row && typeof row.raw_json === "string" ? (JSON.parse(row.raw_json) as BuildRecord) : null;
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
      const where: string[] = [];
      const params: unknown[] = [];

      if (opts.assetType) {
        where.push("a.asset_type = ?");
        params.push(opts.assetType);
      }
      if (opts.reviewStatus) {
        where.push("a.review_status = ?");
        params.push(opts.reviewStatus);
      }
      if (opts.hasText !== undefined) {
        where.push("a.has_text = ?");
        params.push(opts.hasText ? 1 : 0);
      }
      if (opts.emotion) {
        where.push("a.emotion_json LIKE ?");
        params.push(`%"${opts.emotion}"%`);
      }
      if (opts.intent) {
        where.push("a.intent_json LIKE ?");
        params.push(`%"${opts.intent}"%`);
      }
      if (opts.motif) {
        where.push("a.motif_json LIKE ?");
        params.push(`%"${opts.motif}"%`);
      }
      if (opts.style) {
        where.push("a.style_json LIKE ?");
        params.push(`%"${opts.style}"%`);
      }

      if (queryText.length >= 3) {
        const ftsQuery = sanitizeFtsQuery(queryText);
        if (ftsQuery) {
          const sql = `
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
              return rows.map((r) => JSON.parse(String(r.raw_json)) as BuildRecord);
            }
          } catch {
            // Fall through to LIKE query below
          }
        }
      }

      if (queryText.length > 0) {
        const like = `%${queryText}%`;
        where.push(
          "(a.name_ja LIKE ? OR a.description_ja LIKE ? OR a.tags_text LIKE ? OR COALESCE(a.text_ja, '') LIKE ? OR COALESCE(a.name_en, '') LIKE ? OR COALESCE(a.description_en, '') LIKE ?)"
        );
        params.push(like, like, like, like, like, like);
      }

      const sql = `
        SELECT a.raw_json
        FROM assets a
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        LIMIT ?
      `;
      const rows = this.db.prepare(sql).all(...params, limit);
      return rows.map((r) => JSON.parse(String(r.raw_json)) as BuildRecord);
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

    return [...candidates.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  getDatasetStats(): DatasetStats {
    if (this.db) {
      const totalRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM assets").get();
      const pkgRow = this.db.prepare("SELECT COUNT(DISTINCT package_id) AS cnt FROM assets").get();
      const typeRows = this.db
        .prepare("SELECT asset_type, COUNT(*) AS cnt FROM assets GROUP BY asset_type")
        .all();
      const revRows = this.db
        .prepare("SELECT review_status, COUNT(*) AS cnt FROM assets GROUP BY review_status")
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
