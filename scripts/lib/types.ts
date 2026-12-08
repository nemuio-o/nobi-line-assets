export type AssetType = "sticker" | "emoji";
export type TypeDir = "stickers" | "emojis";
export type DataRoot = "data" | "examples";
export type PackageStatus = "active" | "retired";
export type ResourceType = "STATIC" | "ANIMATION" | "SOUND" | "MESSAGE";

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

export type Motif =
  | "animal"
  | "human"
  | "character"
  | "food"
  | "object"
  | "nature"
  | "text_only"
  | "abstract";

export type Style =
  | "cute"
  | "surreal"
  | "polite"
  | "dialect"
  | "handdrawn"
  | "pixel"
  | "retro"
  | "minimal"
  | "pop"
  | "realistic";

export type KeywordSource = "line" | "human" | "vision";
export type DescriptionSource = "human" | "llm" | "vision";
export type ReviewStatus = "draft" | "reviewed";

export interface LocalizedText {
  ja: string;
  en?: string;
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

export interface PackageItem {
  id: string;
  resource_type?: ResourceType;
  name: LocalizedText;
  emotion: Emotion[];
  intent?: Intent[];
  tags?: string[];
  has_text?: boolean;
  text_ja?: string;
  motif?: Motif[];
  style?: Style[];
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
  items: PackageItem[];
}

export interface PackageContext {
  file?: string;
  typeDir: string;
  packageId: string;
  shard?: string;
  display?: string;
}

export interface PackageEntry {
  file: string;
  typeDir: TypeDir;
  shard?: string;
  packageId: string;
}

export interface JsonSchema {
  $schema?: string;
  $id?: string;
  title?: string;
  description?: string;
  type?: string | string[];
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

export interface StamponomyRecord {
  asset_type: AssetType;
  package_id: string;
  package_status: PackageStatus;
  asset_id: string;
  resource_type?: ResourceType;
  name: LocalizedText;
  emotion: Emotion[];
  intent?: Intent[];
  tags?: string[];
  has_text?: boolean;
  text_ja?: string;
  motif?: Motif[];
  style?: Style[];
  description: LocalizedText;
  provenance: Provenance;
  review: Review;
  contributors?: string[];
  updated_at?: string;
}

export interface Manifest {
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

export interface Stats {
  schema_version: 1;
  packages: number;
  records: number;
  stickers: number;
  emojis: number;
  reviewed: number;
  draft: number;
  updated_at: string;
}
