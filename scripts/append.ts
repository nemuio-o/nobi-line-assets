#!/usr/bin/env node
// Easy-append CLI for ingesting new packages (.json, .jsonl, or directories) into
// sharded data/<stickers|emojis>/<shard>.jsonl files with automatic normalization,
// schema validation, and cross-file deduplication.
//
// Usage:
//   node scripts/append.ts <file-or-dir>... [--upsert] [--dry-run]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  ROOT,
  discoverPackageEntries,
  numCompare,
  packageShardName,
  packageShardRelPath,
} from "./lib/fs.ts";
import { checkPackage } from "./lib/records.ts";
import { readEntryPackages, writeEntryPackages } from "./lib/store.ts";
import type { JsonSchema, PackageRecord, ResourceType, TypeDir } from "./lib/types.ts";

const SCHEMA_PATH = path.join(ROOT, "schema", "package.schema.json");
const VALID_RESOURCE_TYPES = new Set<ResourceType>(["STATIC", "ANIMATION", "SOUND", "MESSAGE"]);
const VALID_AUDIENCE = new Set(["friends", "family", "partner", "work", "general"]);
const VALID_TONE = new Set(["polite", "casual", "slang", "formal", "playful"]);
const VALID_MOTIF = new Set([
  "animal",
  "human",
  "character",
  "food",
  "object",
  "nature",
  "text_only",
  "abstract",
]);
const VALID_STYLE = new Set([
  "cute",
  "surreal",
  "polite",
  "dialect",
  "handdrawn",
  "pixel",
  "retro",
  "minimal",
  "pop",
  "realistic",
]);
const VALID_EMOTION = new Set([
  "joy",
  "sadness",
  "anger",
  "fear",
  "surprise",
  "disgust",
  "love",
  "gratitude",
  "confusion",
  "calm",
  "excitement",
  "tired",
]);

function mapAudience(val: string): string | null {
  const s = val.trim().toLowerCase();
  if (VALID_AUDIENCE.has(s)) return s;
  if (/colleague|coworker|work|business|office|boss|team|client|senior|junior|職場|仕事|同僚|上司/.test(s)) return "work";
  if (/couple|lover|partner|boyfriend|girlfriend|spouse|romance|恋人|カップル/.test(s)) return "partner";
  if (/family|parent|mom|dad|mother|father|child|kid|sibling|家族|親|ママ|パパ/.test(s)) return "family";
  if (/friend|buddy|peer|close|student|classmate|school|友達|友人/.test(s)) return "friends";
  return "general";
}

function mapTone(val: string): string {
  const s = val.trim().toLowerCase();
  if (VALID_TONE.has(s)) return s;
  if (/polite|keigo|respect|丁寧|敬語/.test(s)) return "polite";
  if (/formal|business|official|フォーマル/.test(s)) return "formal";
  if (/slang|rough|net|ネット|スラング/.test(s)) return "slang";
  if (/playful|humor|funny|cute|cheerful|comic|fun|joke|affection|ゆる|ほのぼの|面白|ユーモア/.test(s)) return "playful";
  return "casual";
}

function mapMotif(val: string): string {
  const s = val.trim().toLowerCase();
  if (VALID_MOTIF.has(s)) return s;
  if (/text|word|letter|typo|moji|message|文字|テキスト/.test(s)) return "text_only";
  if (/cat|dog|bear|rabbit|bunny|bird|squirrel|fox|wolf|panda|penguin|duck|chick|frog|pig|cow|horse|sheep|mouse|hamster|hedgehog|otter|seal|whale|fish|shark|dino|dragon|insect|bee|butterfly|animal|pet|neko|inu|kuma|usagi|shiba|capybara|alpaca|owl|tiger|lion|monkey|deer|turtle|動物|猫|犬|熊|うさぎ|鳥/.test(s)) return "animal";
  if (/human|girl|boy|man|woman|person|people|lady|guy|child|kid|baby|couple|family|office|worker|student|grandma|grandpa|princess|hero|人|女|男|子/.test(s)) return "human";
  if (/food|drink|eat|coffee|tea|cake|sweet|bread|rice|ramen|sushi|fruit|meal|snack|beer|alcohol|食|飲/.test(s)) return "food";
  if (/nature|plant|flower|tree|wood|leaf|leaves|star|moon|sun|sky|cloud|rain|snow|sea|ocean|mountain|season|cherry|sakura|自然|花|木|植物/.test(s)) return "nature";
  if (/abstract|pattern|sparkle|heart|effect|line|geometric|bg|抽象/.test(s)) return "abstract";
  if (/char|mascot|monster|ghost|yokai|alien|robot|fairy|angel|devil|slime|chibi|キャラ/.test(s)) return "character";
  return "object";
}

function mapStyle(val: string): string {
  const s = val.trim().toLowerCase();
  if (VALID_STYLE.has(s)) return s;
  if (/hand_?drawn|handwritten|sketch|pencil|crayon|watercolor|ink|brush|doodle|ゆる|手描|手書/.test(s)) return "handdrawn";
  if (/minimal|simple|clean|flat|line_?art|monochrome|シンプル|ミニマル/.test(s)) return "minimal";
  if (/cute|kawaii|pastel|soft|warm|fluffy|chibi|gentle|sweet|healing|かわいい|可愛|ほのぼの|癒/.test(s)) return "cute";
  if (/surreal|funny|humor|gag|meme|weird|absurd|comic|シュール|面白|ネタ/.test(s)) return "surreal";
  if (/polite|keigo|business|formal|丁寧|敬語/.test(s)) return "polite";
  if (/dialect|kansai|hakata|方言|関西/.test(s)) return "dialect";
  if (/pixel|dot|8bit|ドット/.test(s)) return "pixel";
  if (/retro|vintage|showa|nostalgic|classic|レトロ|昭和/.test(s)) return "retro";
  if (/realistic|photo|3d|real|リアル|写真/.test(s)) return "realistic";
  return "pop";
}

function mapEmotion(val: string): string {
  const s = val.trim().toLowerCase();
  if (VALID_EMOTION.has(s)) return s;
  if (/happy|cheer|glad|smile|laugh|fun|delight/.test(s)) return "joy";
  if (/sad|cry|lonely|sorry|depress/.test(s)) return "sadness";
  if (/angry|mad|annoy|frustrat|rage/.test(s)) return "anger";
  if (/scare|afraid|nervous|anxious|worry/.test(s)) return "fear";
  if (/shock|amaze|wow|startle/.test(s)) return "surprise";
  if (/gross|ew|yuk|hate/.test(s)) return "disgust";
  if (/heart|affection|romance|cute|like/.test(s)) return "love";
  if (/thank|appreciat|grateful/.test(s)) return "gratitude";
  if (/confus|embarrass|shy|awkward|huh|question/.test(s)) return "confusion";
  if (/excit|hype|energy|pumped/.test(s)) return "excitement";
  if (/sleep|exhaust|fatigue|lazy|yawn/.test(s)) return "tired";
  return "calm";
}

function mapEnumArray(raw: unknown, mapper: (v: string) => string | null, maxLen = 5): string[] {
  const arr = Array.isArray(raw) ? raw : typeof raw === "string" && raw.trim() ? [raw] : [];
  const out: string[] = [];
  for (const el of arr) {
    if (typeof el !== "string" || !el.trim()) continue;
    const mapped = mapper(el);
    if (mapped && !out.includes(mapped)) out.push(mapped);
    if (out.length >= maxLen) break;
  }
  return out;
}

function usage(): void {
  console.log(
    [
      "Usage: node scripts/append.ts <file-or-dir>... [options]",
      "",
      "  <file-or-dir>...  Input .json files, .jsonl files, or directories (recursive)",
      "  --upsert          Overwrite existing packages with the same (type, package_id)",
      "  --dry-run         Validate and report changes without writing to data/",
      "  -h, --help        Show this help message",
    ].join("\n")
  );
}

function collectInputFiles(targets: readonly string[]): string[] {
  const out: string[] = [];
  const walk = (p: string): void => {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const entry of readdirSync(p, { withFileTypes: true })) {
        walk(path.join(p, entry.name));
      }
    } else if (st.isFile() && (p.endsWith(".json") || p.endsWith(".jsonl"))) {
      out.push(p);
    }
  };
  for (const target of targets) {
    const abs = path.resolve(process.cwd(), target);
    if (!existsSync(abs)) {
      console.error(`Input path not found: ${target}`);
      process.exit(1);
    }
    walk(abs);
  }
  return out.sort();
}

function normalizeIncomingPackage(
  raw: Record<string, unknown>,
  allowedPkgKeys: Set<string>,
  allowedCtxKeys: Set<string>,
  allowedItemKeys: Set<string>,
  validIntent: Set<string>
): PackageRecord {
  const pkg: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (allowedPkgKeys.has(k) && v !== undefined && v !== null) pkg[k] = v;
  }
  if (pkg.package_id !== undefined) pkg.package_id = String(pkg.package_id);
  if (pkg.schema_version === undefined) pkg.schema_version = 1;
  if (pkg.license === undefined) pkg.license = "CC0-1.0";
  if (pkg.status === undefined) pkg.status = "active";

  if (pkg.context !== undefined) {
    if (typeof pkg.context === "object" && !Array.isArray(pkg.context)) {
      const ctxIn = pkg.context as Record<string, unknown>;
      const ctxOut: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(ctxIn)) {
        if (allowedCtxKeys.has(k) && v !== undefined && v !== null) ctxOut[k] = v;
      }
      if (ctxOut.audience !== undefined) {
        const mapped = mapEnumArray(ctxOut.audience, mapAudience, 5);
        if (mapped.length > 0) ctxOut.audience = mapped;
        else delete ctxOut.audience;
      }
      if (typeof ctxOut.tone === "string") {
        ctxOut.tone = mapTone(ctxOut.tone);
      } else if (ctxOut.tone !== undefined) {
        delete ctxOut.tone;
      }
      if (typeof ctxOut.dialect === "string" && !ctxOut.dialect.trim()) {
        delete ctxOut.dialect;
      }
      if (ctxOut.summary !== undefined) {
        if (typeof ctxOut.summary === "string") {
          if (ctxOut.summary.trim()) ctxOut.summary = { ja: ctxOut.summary.trim() };
          else delete ctxOut.summary;
        } else if (typeof ctxOut.summary === "object" && !Array.isArray(ctxOut.summary)) {
          const sObj = ctxOut.summary as Record<string, unknown>;
          if (typeof sObj.ja !== "string" || !sObj.ja.trim()) delete ctxOut.summary;
        } else {
          delete ctxOut.summary;
        }
      }
      if (Object.keys(ctxOut).length > 0) pkg.context = ctxOut;
      else delete pkg.context;
    } else {
      delete pkg.context;
    }
  }

  const rawItems = Array.isArray(pkg.items) ? pkg.items : [];
  const pkgType = pkg.type === "emoji" ? "emoji" : "sticker";
  const normalizedItems = rawItems
    .filter((it): it is Record<string, unknown> => it !== null && typeof it === "object" && !Array.isArray(it))
    .map((item) => {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(item)) {
        if (allowedItemKeys.has(k) && v !== undefined && v !== null) copy[k] = v;
      }
      if (copy.id !== undefined) copy.id = String(copy.id);
      if (typeof copy.text_ja === "string") {
        const t = copy.text_ja.trim();
        if (!t) delete copy.text_ja;
        else copy.text_ja = t;
      } else {
        delete copy.text_ja;
      }
      if (pkgType === "emoji") {
        delete copy.resource_type;
      } else if (typeof copy.resource_type !== "string" || !VALID_RESOURCE_TYPES.has(copy.resource_type as ResourceType)) {
        const rawRt = String(copy.resource_type ?? "");
        if (rawRt === "POPUP" || rawRt === "POPUP_SOUND") copy.resource_type = "ANIMATION";
        else if (rawRt === "NAME_TEXT" || rawRt === "PER_STICKER_TEXT") copy.resource_type = "MESSAGE";
        else copy.resource_type = "STATIC";
      }
      if (copy.motif !== undefined) {
        const m = mapEnumArray(copy.motif, mapMotif, 5);
        if (m.length > 0) copy.motif = m;
        else delete copy.motif;
      }
      if (copy.style !== undefined) {
        const st = mapEnumArray(copy.style, mapStyle, 5);
        if (st.length > 0) copy.style = st;
        else delete copy.style;
      }
      if (copy.emotion !== undefined) {
        const em = mapEnumArray(copy.emotion, mapEmotion, 5);
        copy.emotion = em.length > 0 ? em : ["calm"];
      }
      if (copy.intent !== undefined && validIntent.size > 0) {
        const arr = mapEnumArray(copy.intent, (v) => (validIntent.has(v.toLowerCase()) ? v.toLowerCase() : null), 5);
        if (arr.length > 0) copy.intent = arr;
        else delete copy.intent;
      }
      if (Array.isArray(copy.tags)) {
        const deduped = [...new Set(copy.tags.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()))];
        if (deduped.length > 0) copy.tags = deduped;
        else delete copy.tags;
      }
      if (copy.name === undefined && typeof copy.description === "object" && copy.description !== null) {
        const ja = (copy.description as Record<string, unknown>).ja;
        if (typeof ja === "string" && ja.trim()) copy.name = { ja: ja.trim().slice(0, 30) };
      }
      return copy;
    })
    .sort((a, b) => numCompare(String(a.id ?? ""), String(b.id ?? "")));

  pkg.items = normalizedItems;
  return pkg as unknown as PackageRecord;
}

function main(): void {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    usage();
    return;
  }

  const upsert = argv.includes("--upsert");
  const dryRun = argv.includes("--dry-run");
  const inputs = argv.filter((a) => !a.startsWith("-"));
  if (inputs.length === 0) {
    usage();
    process.exit(1);
  }

  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as JsonSchema;
  const defs = (schema.$defs ?? {}) as Record<string, Record<string, unknown>>;
  const allowedPkgKeys = new Set(Object.keys((schema.properties ?? {}) as Record<string, unknown>));
  const allowedCtxKeys = new Set(Object.keys(((defs.packageContext?.properties ?? {}) as Record<string, unknown>)));
  const itemProps = (defs.item?.properties ?? {}) as Record<string, Record<string, unknown>>;
  const allowedItemKeys = new Set(Object.keys(itemProps));
  const intentEnum = ((itemProps.intent?.items as Record<string, unknown> | undefined)?.enum ?? []) as string[];
  const validIntent = new Set(intentEnum);

  const existingPkgKeys = new Set<string>();
  const existingStickerItemIds = new Set<string>();

  for (const entry of discoverPackageEntries(["data"])) {
    for (const pkg of readEntryPackages(entry)) {
      existingPkgKeys.add(`${pkg.type}:${pkg.package_id}`);
      if (pkg.type === "sticker") {
        for (const item of pkg.items) existingStickerItemIds.add(item.id);
      }
    }
  }

  const inputFiles = collectInputFiles(inputs);
  const shardBuckets = new Map<string, { typeDir: TypeDir; shard: string; incoming: PackageRecord[] }>();

  let addedPackages = 0;
  let updatedPackages = 0;
  let addedItems = 0;
  let skippedDupPkg = 0;
  let skippedDupItem = 0;
  let invalidCount = 0;

  const processRecord = (rawRec: unknown, label: string): void => {
    if (rawRec === null || typeof rawRec !== "object" || Array.isArray(rawRec)) {
      console.error(`SKIP invalid object: ${label}`);
      invalidCount++;
      return;
    }
    const candidate = normalizeIncomingPackage(
      rawRec as Record<string, unknown>,
      allowedPkgKeys,
      allowedCtxKeys,
      allowedItemKeys,
      validIntent
    );
    const typeDir: TypeDir = candidate.type === "emoji" ? "emojis" : "stickers";
    const shard = packageShardName(typeDir, String(candidate.package_id ?? ""));
    const errs = checkPackage(schema, candidate, { typeDir, shard });
    if (errs.length > 0) {
      if (invalidCount < 30) {
        console.error(`SKIP schema error (${label}): ${errs.slice(0, 3).join("; ")}`);
      }
      invalidCount++;
      return;
    }

    const pkgKey = `${candidate.type}:${candidate.package_id}`;
    const exists = existingPkgKeys.has(pkgKey);
    if (exists && !upsert) {
      skippedDupPkg++;
      return;
    }

    if (!exists && candidate.type === "sticker") {
      const dupItem = candidate.items.find((it) => existingStickerItemIds.has(it.id));
      if (dupItem) {
        skippedDupItem++;
        return;
      }
    }

    const relPath = packageShardRelPath(typeDir, candidate.package_id);
    let bucket = shardBuckets.get(relPath);
    if (!bucket) {
      bucket = { typeDir, shard, incoming: [] };
      shardBuckets.set(relPath, bucket);
    }
    bucket.incoming.push(candidate);
    existingPkgKeys.add(pkgKey);
    if (candidate.type === "sticker") {
      for (const it of candidate.items) existingStickerItemIds.add(it.id);
    }
    if (exists) updatedPackages++;
    else addedPackages++;
    addedItems += candidate.items.length;
  };

  for (const file of inputFiles) {
    const raw = readFileSync(file, "utf8");
    if (file.endsWith(".jsonl")) {
      const lines = raw.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i]!.trim();
        if (!trimmed) continue;
        try {
          processRecord(JSON.parse(trimmed), `${file}:${i + 1}`);
        } catch (err) {
          console.error(`SKIP invalid JSONL (${file}:${i + 1}): ${String(err)}`);
          invalidCount++;
        }
      }
    } else {
      try {
        processRecord(JSON.parse(raw), file);
      } catch (err) {
        console.error(`SKIP invalid JSON (${file}): ${String(err)}`);
        invalidCount++;
      }
    }
  }

  if (!dryRun) {
    for (const [relPath, bucket] of shardBuckets.entries()) {
      const entry = {
        file: relPath,
        typeDir: bucket.typeDir,
        shard: bucket.shard,
        format: "jsonl" as const,
      };
      const current = readEntryPackages(entry);
      const byId = new Map<string, PackageRecord>();
      for (const pkg of current) byId.set(pkg.package_id, pkg);
      for (const pkg of bucket.incoming) byId.set(pkg.package_id, pkg);
      writeEntryPackages(entry, [...byId.values()]);
    }
  }

  console.log(
    `${dryRun ? "Dry-run" : "Appended"} summary:\n` +
      `  added packages:   ${addedPackages}\n` +
      `  updated packages: ${updatedPackages}\n` +
      `  items ingested:   ${addedItems}\n` +
      `  shards touched:   ${shardBuckets.size}\n` +
      `  skipped dup pkg:  ${skippedDupPkg}\n` +
      `  skipped dup item: ${skippedDupItem}\n` +
      `  invalid skipped:  ${invalidCount}`
  );
}

main();
