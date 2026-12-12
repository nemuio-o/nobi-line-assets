#!/usr/bin/env node
import path from 'node:path';
// Enriches missing package-level `context` metadata (tone, audience, dialect, summary)
// and optional item-level attributes (motif, style, has_text, text_ja) deterministically
// from existing visually-inspected Japanese descriptions, names, emotions, intents, and tags.
//
// Usage:
//   node scripts/enrich-context.ts --dry-run   # preview coverage stats without writing
//   node scripts/enrich-context.ts --apply     # enrich and save canonical JSON under data/
import { pathToFileURL } from "node:url";
import { discoverPackageEntries } from "./lib/fs.ts";
import { readEntryPackages, writeEntryPackages } from "./lib/store.ts";
import type {
  AssetItem,
  PackageAudience,
  PackageContextMeta,
  PackageRecord,
  PackageTone,
} from "./lib/types.ts";

const MOTIF_RULES: ReadonlyArray<{ key: string; re: RegExp }> = [
  {
    key: "animal",
    re: /猫|ネコ|ねこ|犬|イヌ|いぬ|柴犬|うさぎ|ウサギ|兎|くま|クマ|熊|パンダ|鳥|インコ|ペンギン|ハムスター|リス|キツネ|タヌキ|ブタ|豚|牛|羊|ヤギ|ライオン|トラ|サル|猿|カエル|アザラシ|カワウソ|イルカ|クジラ|魚|ペンギン|ひよこ|ヒヨコ|ニワトリ|動物|わんこ|にゃんこ|コーギー|ポメラニアン|チワワ|ダックス/u,
  },
  {
    key: "human",
    re: /女の子|男の子|女性|男性|サラリーマン|OL|おじさん|おばさん|おじいちゃん|おばあちゃん|赤ちゃん|子ども|子供|学生|女子|男子|カップル|ママ|パパ|人|人物|主婦|看護師|先生|忍者|侍/u,
  },
  {
    key: "food",
    re: /ラーメン|寿司|すし|コーヒー|カフェ|ケーキ|スイーツ|パン|おにぎり|カレー|焼肉|酒|ビール|お茶|抹茶|いちご|イチゴ|りんご|バナナ|料理|食べ物|ご飯|ごはん|弁当|お菓子|アイス|チョコ|ピザ/u,
  },
  {
    key: "nature",
    re: /花|桜|バラ|ひまわり|葉|木|森|山|海|空|雲|雨|雪|虹|太陽|月|星|季節|春|夏|秋|冬|自然/u,
  },
  {
    key: "text_only",
    re: /文字だけ|文字のみ|デカ文字|大きな文字|筆文字|テキストのみ|吹き出しのみ/u,
  },
  {
    key: "object",
    re: /スマホ|パソコン|PC|時計|車|電車|布団|ベッド|傘|メガネ|眼鏡|本|手紙|プレゼント|リボン|ハート|音符|電球|カバン|お金|コイン/u,
  },
];

const STYLE_RULES: ReadonlyArray<{ key: string; re: RegExp }> = [
  { key: "cute", re: /かわいい|可愛い|ゆるかわ|キュート|ほっこり|もふもふ|ふわふわ|パステル|ピンク|デフォルメ|愛らしい/u },
  { key: "surreal", re: /シュール|真顔|無表情|虚無|じっと見つめ|シュール系|ツッコミ|変顔|シュールな/u },
  { key: "polite", re: /敬語|丁寧|お辞儀|ペコリ|ぺこり|承知|かしこまり|お疲れ様|ありがとうござい|申し訳|お願いいたし|ビジネス/u },
  { key: "dialect", re: /関西弁|大阪弁|京都弁|博多弁|名古屋弁|東北弁|津軽弁|沖縄方言|うちなーぐち|方言|なんでやねん|おおきに|あかん|ほんまに|せやな|知らんけど|なんばしよっと|よかばい|ばってん|めんこい|けっぱれ|んだべ|めんそーれ/u },
  { key: "handdrawn", re: /手描き|手書き|ゆるい線|落書き|鉛筆|色鉛筆|クレヨン|水彩|スケッチ|絵本風/u },
  { key: "pixel", re: /ドット絵|ピクセル|8bit|レトロゲーム/u },
  { key: "retro", re: /昭和|レトロ|劇画|浮世絵|筆文字|ヴィンテージ|昔ながら/u },
  { key: "minimal", re: /シンプル|モノクロ|白黒|線画|ミニマル|棒人間/u },
  { key: "pop", re: /ポップ|カラフル|ネオン|派手|アメコミ|キラキラ/u },
  { key: "realistic", re: /リアル|実写|写真|写実|精密/u },
];

const DIALECT_RULES: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "関西弁", re: /関西弁|大阪弁|京都弁|なんでやねん|おおきに|あかん|ほんまに|せやな|知らんけど|どないやねん/u },
  { name: "博多弁", re: /博多弁|九州弁|なんばしよっと|よかよ|よかばい|好いとー|ばってん/u },
  { name: "名古屋弁", re: /名古屋弁|だがや|みゃあ|でら|どえりゃあ/u },
  { name: "東北弁", re: /東北弁|津軽弁|仙台弁|めんこい|けっぱれ|んだべ|だべさ|だっぺ/u },
  { name: "沖縄方言", re: /沖縄弁|沖縄方言|うちなーぐち|めんそーれ|なんくるないさ|ちばりよー|はいさい/u },
];

const EMOTION_JA: Record<string, string> = {
  joy: "喜び",
  gratitude: "感謝",
  love: "愛情",
  sadness: "悲しみ",
  anger: "怒り",
  surprise: "驚き",
  confusion: "戸惑い",
  tired: "疲労・リラックス",
  calm: "穏やかさ",
  excitement: "盛り上がり",
  fear: "不安・恐れ",
  disgust: "呆れ・苦手",
};

const INTENT_JA: Record<string, string> = {
  greeting: "あいさつ",
  farewell: "別れ・おやすみ",
  thanks: "お礼",
  apology: "謝罪",
  request: "お願い",
  agree: "同意",
  refuse: "断り",
  celebrate: "お祝い",
  encourage: "応援",
  comfort: "慰め・気遣い",
  question: "質問",
  answer: "返答",
  ok: "了解・OK",
  no: "否定・NG",
};

const TONE_JA: Record<PackageTone, string> = {
  polite: "丁寧な表現",
  formal: "フォーマルな敬語表現",
  casual: "親しみやすい日常表現",
  slang: "くだけたネット・若者風表現",
  playful: "ユーモア・ノリの良い表現",
};

const TEXT_QUOTE_RE = /(?:「([^「」]{1,30})」|『([^『』]{1,30})』)/u;
const ONLY_SYMBOL_RE = /^[!?！？♪♫♡♥★☆※・…\.\-\+×○◎△□■◆◇]+$/u;
const POSE_QUOTE_RE = /(?:」|』)(?:のポーズ|というポーズ|のジェスチャー|のサイン|のマーク|マーク)/u;

export function inferItemAttributes(item: AssetItem): {
  motifAdded: boolean;
  styleAdded: boolean;
  textAdded: boolean;
} {
  const combined = [item.name.ja, item.description.ja, ...(item.tags ?? [])].join(" ");
  let motifAdded = false;
  let styleAdded = false;
  let textAdded = false;

  if (!item.motif || item.motif.length === 0) {
    const matched = MOTIF_RULES.filter((r) => r.re.test(combined)).map((r) => r.key);
    if (matched.length > 0) {
      item.motif = matched.slice(0, 3);
      motifAdded = true;
    }
  }

  if (!item.style || item.style.length === 0) {
    const matched = STYLE_RULES.filter((r) => r.re.test(combined)).map((r) => r.key);
    if (matched.length > 0) {
      item.style = matched.slice(0, 3);
      styleAdded = true;
    }
  }

  const quoteMatch = TEXT_QUOTE_RE.exec(item.description.ja);
  const quoted = (quoteMatch?.[1] ?? quoteMatch?.[2])?.trim();
  const isCleanQuote = Boolean(quoted && !ONLY_SYMBOL_RE.test(quoted) && !POSE_QUOTE_RE.test(item.description.ja));

  if (item.has_text === undefined) {
    if (isCleanQuote && quoted) {
      item.has_text = true;
      if (!item.text_ja) item.text_ja = quoted;
      textAdded = true;
    } else if (/文字なし|セリフなし|テキストなし/u.test(item.description.ja)) {
      item.has_text = false;
      textAdded = true;
    }
  } else if (item.has_text === true && !item.text_ja && quoted) {
    item.text_ja = quoted;
    textAdded = true;
  }

  return { motifAdded, styleAdded, textAdded };
}

function topKeys(counts: Map<string, number>, max: number): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, max)
    .map(([k]) => k);
}

export function inferPackageContext(pkg: PackageRecord): PackageContextMeta {
  const allText = pkg.items
    .map((it) => [it.name.ja, it.description.ja, ...(it.tags ?? [])].join(" "))
    .join("\n");

  const politeHits = (allText.match(/敬語|丁寧|お疲れ様|ありがとうござい|よろしくお願|承知|かしこまり|申し訳|すみません|失礼|お辞儀/gu) ?? []).length;
  const formalHits = (allText.match(/ビジネス|仕事|会社|上司|業務|お世話になって|謹賀|ご査収|ご確認/gu) ?? []).length;
  const slangHits = (allText.match(/草|ワロタ|ぴえん|尊い|マジ|ヤバ|やば|www|オタク|推[しす]|メンヘラ|地雷/gu) ?? []).length;
  const playfulHits = (allText.match(/シュール|爆笑|ドヤ|変顔|ツッコミ|おちゃめ|ギャグ|ダジャレ|はしゃぐ|ノリノリ|ふざけ/gu) ?? []).length;

  let tone: PackageTone = "casual";
  if (formalHits >= 4 && politeHits >= 6) tone = "formal";
  else if (politeHits >= 5) tone = "polite";
  else if (slangHits >= 4) tone = "slang";
  else if (playfulHits >= 5) tone = "playful";

  const audienceSet = new Set<PackageAudience>();
  if (formalHits >= 2 || politeHits >= 6) audienceSet.add("work");
  if ((allText.match(/ラブラブ|大好き|愛してる|キス|ハグ|カップル|彼氏|彼女|デート/gu) ?? []).length >= 3) {
    audienceSet.add("partner");
  }
  if ((allText.match(/ママ|パパ|家族|子ども|子供|おかえり|ただいま|お母さん|お父さん/gu) ?? []).length >= 3) {
    audienceSet.add("family");
  }
  if (tone === "casual" || tone === "slang" || tone === "playful") {
    audienceSet.add("friends");
  }
  if (audienceSet.size === 0 || (audienceSet.size === 1 && audienceSet.has("friends"))) {
    audienceSet.add("general");
  }
  const audience = [...audienceSet] as PackageAudience[];

  let dialect = "標準語";
  let bestDialectCount = 0;
  for (const rule of DIALECT_RULES) {
    const count = (allText.match(new RegExp(rule.re.source, "gu")) ?? []).length;
    if (count >= 2 && count > bestDialectCount) {
      dialect = rule.name;
      bestDialectCount = count;
    }
  }

  const emotionCounts = new Map<string, number>();
  const intentCounts = new Map<string, number>();
  const motifCounts = new Map<string, number>();
  for (const it of pkg.items) {
    for (const e of it.emotion) emotionCounts.set(e, (emotionCounts.get(e) ?? 0) + 1);
    for (const i of it.intent ?? []) intentCounts.set(i, (intentCounts.get(i) ?? 0) + 1);
    for (const m of it.motif ?? []) motifCounts.set(m, (motifCounts.get(m) ?? 0) + 1);
  }

  const topIntents = topKeys(intentCounts, 3).map((k) => INTENT_JA[k] ?? k);
  const topEmotions = topKeys(emotionCounts, 2).map((k) => EMOTION_JA[k] ?? k);
  const topMotif = topKeys(motifCounts, 1)[0];

  const motifPhrase: Record<string, string> = {
    animal: "動物キャラクターを中心に、",
    human: "人物キャラクターを中心に、",
    food: "食べ物・グルメモチーフを中心に、",
    nature: "自然・季節モチーフを中心に、",
    text_only: "大きな文字表現を中心に、",
    object: "日常アイテムを交えつつ、",
  };
  const prefix = topMotif && motifPhrase[topMotif] ? motifPhrase[topMotif] : "";
  const focus =
    topIntents.length > 0
      ? `${topIntents.join("・")}などのやり取りに使える`
      : topEmotions.length > 0
        ? `${topEmotions.join("・")}の感情を伝える`
        : "日常会話のさまざまな場面で使える";
  const kindJa = pkg.type === "emoji" ? "絵文字" : "スタンプ";
  const dialectNote = dialect !== "標準語" ? `（${dialect}）` : "";

  const summaryJa = `${prefix}${focus}${TONE_JA[tone]}${dialectNote}の${kindJa}セット（全${pkg.items.length}種）。`;

  return {
    tone,
    audience,
    dialect,
    summary: { ja: summaryJa },
  };
}

function usage(): void {
  console.log(
    [
      "Usage: node scripts/enrich-context.ts [options]",
      "",
      "  --dry-run   Compute and print enrichment summary without writing files",
      "  --apply     Enrich missing package `context` and item attributes under data/",
      "  -h, --help  Show this help message",
    ].join("\n")
  );
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }

  const apply = args.includes("--apply");
  const dryRun = args.includes("--dry-run");
  if (!apply && !dryRun) {
    usage();
    process.exit(1);
  }

  const entries = discoverPackageEntries(["data"]);
  let totalPackages = 0;
  let pkgContextAdded = 0;
  let motifAdded = 0;
  let styleAdded = 0;
  let textAdded = 0;
  let filesModified = 0;
  const toneCounts: Record<string, number> = {};
  const dialectCounts: Record<string, number> = {};

  for (const entry of entries) {
    const pkgs = readEntryPackages(entry);
    let entryChanged = false;

    for (const pkg of pkgs) {
      totalPackages++;
      for (const item of pkg.items) {
        const res = inferItemAttributes(item);
        if (res.motifAdded) {
          motifAdded++;
          entryChanged = true;
        }
        if (res.styleAdded) {
          styleAdded++;
          entryChanged = true;
        }
        if (res.textAdded) {
          textAdded++;
          entryChanged = true;
        }
      }

      if (!pkg.context || args.includes("--force")) {
        pkg.context = inferPackageContext(pkg);
        pkgContextAdded++;
        entryChanged = true;
      }

      if (pkg.context.tone) {
        toneCounts[pkg.context.tone] = (toneCounts[pkg.context.tone] ?? 0) + 1;
      }
      if (pkg.context.dialect) {
        dialectCounts[pkg.context.dialect] = (dialectCounts[pkg.context.dialect] ?? 0) + 1;
      }
    }

    if (entryChanged) {
      filesModified++;
      if (apply) {
        writeEntryPackages(entry, pkgs);
      }
    }
  }

  console.log(
    `${apply ? "Applied" : "Dry-run"} enrichment across ${totalPackages} package(s):\n` +
      `  files modified:   ${filesModified}\n` +
      `  context added:    ${pkgContextAdded}\n` +
      `  item motif added: ${motifAdded}\n` +
      `  item style added: ${styleAdded}\n` +
      `  item text added:  ${textAdded}\n` +
      `  tones:            ${JSON.stringify(toneCounts)}\n` +
      `  dialects:         ${JSON.stringify(dialectCounts)}`
  );
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
