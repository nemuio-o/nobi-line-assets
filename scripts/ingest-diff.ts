#!/usr/bin/env node
// Incremental discovery & diff helper for finding uncollected LINE sticker/emoji packages,
// prioritized by popularity rankings (official top -> creators top -> emoji top) and
// `sort=POPULAR` keyword search.
// Never writes to data/; optionally writes unreviewed skeleton drafts into drafts/.
//
// Usage:
//   node scripts/ingest-diff.ts --mode ranking [--type sticker|emoji|all] [--limit 50] [--max-pages 100] [--write-drafts]
//   node scripts/ingest-diff.ts --query <keyword> [--type sticker|emoji] [--limit 20] [--write-drafts]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalStringify } from "./lib/json.ts";
import { ROOT, discoverPackageEntries } from "./lib/fs.ts";
import type { AssetType, PackageRecord } from "./lib/types.ts";

const USER_AGENT =
  "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)";

interface Candidate {
  assetType: AssetType;
  packageId: string;
  source: string;
}

function usage(): void {
  console.log(
    [
      "Usage: node scripts/ingest-diff.ts [options]",
      "",
      "  --mode <kind>      \"ranking\" (default when no --query) or \"search\"",
      "  --query <text>     Search query for LINE Store catalog (sorted by POPULAR)",
      "  --type <kind>      \"sticker\", \"emoji\", or \"all\" (default: \"all\" in ranking, \"sticker\" in search)",
      "  --limit <n>        Max new candidates to return (default: 20)",
      "  --max-pages <n>    Max ranking pages per showcase (default: 100)",
      "  --write-drafts     Write unreviewed skeleton files into drafts/",
      "  -h, --help         Show this help message",
    ].join("\n")
  );
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

export function loadExistingIndex(): { packageIds: Set<string>; itemIds: Set<string> } {
  const packageIds = new Set<string>();
  const itemIds = new Set<string>();
  for (const entry of discoverPackageEntries(["data"])) {
    packageIds.add(entry.packageId);
    const pkg = JSON.parse(readFileSync(path.join(ROOT, entry.file), "utf8")) as PackageRecord;
    for (const item of pkg.items) itemIds.add(item.id);
  }
  return { packageIds, itemIds };
}

interface SearchApiResponse {
  items?: Array<{ id?: string; productId?: string }>;
}

async function fetchPopularSearchCandidates(
  query: string,
  assetType: AssetType,
  limit: number,
  existingPackages: ReadonlySet<string>
): Promise<Candidate[]> {
  const endpoint =
    assetType === "emoji"
      ? "https://store.line.me/api/search/emoji"
      : "https://store.line.me/api/search/sticker";

  const found: Candidate[] = [];
  const seen = new Set<string>();
  for (let offset = 0; offset < 5000 && found.length < limit; offset += 20) {
    const url = `${endpoint}?query=${encodeURIComponent(query)}&sort=POPULAR&offset=${offset}&limit=20`;
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) throw new Error(`LINE search API returned HTTP ${res.status}`);
    const data = (await res.json()) as SearchApiResponse;
    const items = data.items ?? [];
    if (items.length === 0) break;
    for (const item of items) {
      const id = String(item.id ?? item.productId ?? "");
      if (!id || existingPackages.has(id) || seen.has(id)) continue;
      seen.add(id);
      found.push({ assetType, packageId: id, source: `search:POPULAR:${query}` });
      if (found.length >= limit) break;
    }
  }
  return found;
}

async function fetchRankingCandidates(
  typeFilter: AssetType | "all",
  limit: number,
  maxPages: number,
  existingPackages: ReadonlySet<string>
): Promise<Candidate[]> {
  const feeds: Array<{ assetType: AssetType; path: string; label: string }> = [];
  if (typeFilter === "all" || typeFilter === "sticker") {
    feeds.push(
      { assetType: "sticker", path: "stickershop/showcase/top/ja", label: "sticker:top" },
      { assetType: "sticker", path: "stickershop/showcase/top_creators/ja", label: "sticker:top_creators" }
    );
  }
  if (typeFilter === "all" || typeFilter === "emoji") {
    feeds.push(
      { assetType: "emoji", path: "emojishop/showcase/top/ja", label: "emoji:top" },
      { assetType: "emoji", path: "emojishop/showcase/top_creators/ja", label: "emoji:top_creators" }
    );
  }

  const found: Candidate[] = [];
  const seen = new Set<string>();

  for (const feed of feeds) {
    const re =
      feed.assetType === "emoji"
        ? /\/emojishop\/product\/([0-9a-f]+)\/ja/g
        : /\/stickershop\/product\/([0-9]+)\/ja/g;

    for (let page = 1; page <= maxPages && found.length < limit; page++) {
      const url = `https://store.line.me/${feed.path}?page=${page}`;
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok) break;
      const html = await res.text();
      const pageIds = new Set<string>();
      for (const m of html.matchAll(re)) {
        if (m[1]) pageIds.add(m[1]);
      }
      if (pageIds.size === 0) break;

      for (const id of pageIds) {
        if (existingPackages.has(id) || seen.has(id)) continue;
        seen.add(id);
        found.push({ assetType: feed.assetType, packageId: id, source: `${feed.label}:p${page}` });
        if (found.length >= limit) break;
      }
    }
    if (found.length >= limit) break;
  }

  return found;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }

  const query = getFlagValue(args, "--query");
  const mode = getFlagValue(args, "--mode") ?? (query ? "search" : "ranking");
  const limit = Math.max(1, Number(getFlagValue(args, "--limit") ?? "20"));
  const maxPages = Math.max(1, Number(getFlagValue(args, "--max-pages") ?? "100"));
  const writeDrafts = args.includes("--write-drafts");
  const rawType = getFlagValue(args, "--type") ?? (mode === "ranking" ? "all" : "sticker");

  const { packageIds } = loadExistingIndex();
  let candidates: Candidate[];

  if (mode === "search") {
    if (!query) {
      console.error("--query is required in search mode");
      usage();
      process.exit(1);
    }
    if (rawType !== "sticker" && rawType !== "emoji") {
      console.error('--type must be "sticker" or "emoji" in search mode');
      process.exit(1);
    }
    candidates = await fetchPopularSearchCandidates(query, rawType, limit, packageIds);
  } else if (mode === "ranking") {
    if (rawType !== "sticker" && rawType !== "emoji" && rawType !== "all") {
      console.error('--type must be "sticker", "emoji", or "all"');
      process.exit(1);
    }
    candidates = await fetchRankingCandidates(rawType, limit, maxPages, packageIds);
  } else {
    console.error(`Unknown --mode "${mode}" (expected "ranking" or "search")`);
    process.exit(1);
  }

  console.log(
    `Found ${candidates.length} uncollected package(s) via ${mode} (excluded ${packageIds.size} existing):`
  );
  for (const c of candidates) {
    console.log(`  - [${c.assetType}] ${c.packageId} (${c.source})`);
  }

  if (writeDrafts && candidates.length > 0) {
    const outDir = path.join(ROOT, "drafts");
    mkdirSync(outDir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    for (const c of candidates) {
      const skeleton = {
        schema_version: 1,
        type: c.assetType,
        package_id: c.packageId,
        license: "CC0-1.0",
        status: "active",
        items: [],
        _note: `Discovered on ${today} via ingest-diff.ts (${c.source}). Populate visually inspected items before moving to data/.`,
      };
      const outPath = path.join(outDir, `${c.assetType}-${c.packageId}.candidate.json`);
      writeFileSync(outPath, canonicalStringify(skeleton), "utf8");
      console.log(`draft -> ${path.relative(ROOT, outPath).replace(/\\/g, "/")}`);
    }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
