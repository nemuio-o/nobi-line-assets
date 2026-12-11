export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];

export type AssetType = "sticker" | "emoji";
export type TypeDir = "stickers" | "emojis";
export type DataRoot = "data" | "examples";
export type ResourceType = "STATIC" | "ANIMATION" | "SOUND" | "MESSAGE";
export type PackageStatus = "active" | "retired";
export type ReviewStatus = "draft" | "reviewed";
export type KeywordSource = "line" | "human" | "vision";
export type DescriptionSource = "human" | "llm" | "vision";
export type PackageTone = "polite" | "casual" | "slang" | "formal" | "playful";
export type PackageAudience = "friends" | "family" | "partner" | "work" | "general";

export type Emotion =
  | "joy"
  | "sadness"
  | "anger"
  | "fear"
  | "surprise"
  | "disgust"
  | "love"
  | "gratitude"
  | "confusion"
  | "calm"
  | "excitement"
  | "tired";

export type Intent =
  | "greeting"
  | "farewell"
  | "thanks"
  | "apology"
  | "request"
  | "agree"
  | "refuse"
  | "celebrate"
  | "encourage"
  | "comfort"
  | "question"
  | "answer"
  | "ok"
  | "no";

export interface LocalizedText {
  ja: string;
  en?: string;
}

export interface PackageContextMeta {
  tone?: PackageTone;
  audience?: PackageAudience[];
  dialect?: string;
  summary?: LocalizedText;
}

export interface Provenance {
  keyword_source: KeywordSource;
  keywords_raw?: string[];
  captured_at: string;
  description_source: DescriptionSource;
}

export interface Review {
  status: ReviewStatus;
  reviewed_by?: string;
  reviewed_at?: string;
}

export interface AssetItem {
  id: string;
  resource_type?: ResourceType;
  name: LocalizedText;
  emotion: Emotion[];
  intent?: Intent[];
  tags?: string[];
  has_text?: boolean;
  text_ja?: string;
  motif?: string[];
  style?: string[];
  description: LocalizedText;
  provenance: Provenance;
  review: Review;
  contributors?: string[];
  updated_at?: string;
}

export interface PackageRecord {
  schema_version: 1;
  type: AssetType;
  package_id: string;
  license: "CC0-1.0";
  status: PackageStatus;
  context?: PackageContextMeta;
  items: AssetItem[];
}

export interface PackageContext {
  typeDir: string;
  packageId?: string;
  shard?: string;
  display?: string;
}

export interface PackageEntry {
  file: string;
  typeDir: TypeDir;
  packageId?: string;
  shard?: string;
  format?: "json" | "jsonl";
}

export type JsonSchemaType =
  | "object"
  | "array"
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "null";

export interface JsonSchema {
  $schema?: string;
  $id?: string;
  title?: string;
  description?: string;
  type?: JsonSchemaType | JsonSchemaType[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean;
  const?: unknown;
  enum?: unknown[];
  items?: JsonSchema;
  uniqueItems?: boolean;
  minItems?: number;
  minLength?: number;
  pattern?: string;
  allOf?: JsonSchema[];
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
}

export interface BuildRecord {
  asset_type: AssetType;
  package_id: string;
  package_status: PackageStatus;
  package_context?: PackageContextMeta;
  asset_id: string;
  resource_type?: ResourceType;
  name?: LocalizedText;
  emotion?: Emotion[];
  intent?: Intent[];
  tags?: string[];
  has_text?: boolean;
  text_ja?: string;
  motif?: string[];
  style?: string[];
  description?: LocalizedText;
  provenance?: Provenance;
  review?: Review;
  contributors?: string[];
  updated_at?: string;
}

export interface BuildManifest {
  schema_version: 1;
  source_commit: string | null;
  include_draft: boolean;
  packages: number;
  items: number;
  drafts_excluded: number;
  by_type: Record<string, number>;
  by_review_status: Record<string, number>;
  by_package_status: Record<string, number>;
}

export interface CoverageStats {
  target_packages: number;
  target_pct: number;
  target_display: string;
  line_catalog_estimate_packages: number;
  line_catalog_pct: number;
  line_catalog_display: string;
}

export interface EnrichmentStats {
  context_packages: number;
  context_pct: number;
  motif_items: number;
  motif_pct: number;
  style_items: number;
  style_pct: number;
  has_text_items: number;
  has_text_pct: number;
  en_items: number;
  en_pct: number;
  reviewed_pct: number;
}

export interface StatsJson {
  schema_version: 1;
  packages: number;
  records: number;
  stickers: number;
  emojis: number;
  reviewed: number;
  draft: number;
  coverage: CoverageStats;
  enrichment: EnrichmentStats;
  updated_at: string;
}

export interface KeywordInputItem {
  id: string;
  resource_type?: ResourceType;
  keyword_source: KeywordSource;
  keywords_raw?: string[];
  captured_at: string;
  description_source?: DescriptionSource;
}

export interface KeywordInputPackage {
  type: AssetType;
  package_id: string;
  items?: KeywordInputItem[];
}

export interface KeywordInputFile {
  packages: KeywordInputPackage[];
}
