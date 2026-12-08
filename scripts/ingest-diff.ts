#!/usr/bin/env node
import { pathToFileURL } from "node:url";
// Incremental discovery & diff helper for finding uncollected LINE sticker/emoji packages.
// Never writes to data/; optionally writes unreviewed skeleton drafts into drafts/.
//
// Usage:
//   node scripts/ingest-diff.ts --query <keyword> [--type sticker|emoji] [--limit 10] [--write-drafts]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalStringify } from "./lib/json.ts";
import { ROOT, discoverPackageEntries } from "./lib/fs.ts";
import type { AssetType, PackageRecord } from "./lib/types.ts";

const USER_AGENT =
  "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)";

function usage(): void {
  console.log(
    [
      "Usage: node scripts/ingest-diff.ts --query <keyword> [options]",
      "",
      "  --query <text>     Search query for LINE Store catalog",
      "  --type <kind>      \"sticker\" (default) or \"emoji\"",
      "  --limit <n>        Max new candidates to return (default: 10)",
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

async function fetchCandidateIds(
  query: string,
  assetType: AssetType,
  limit: number,
  existingPackages: ReadonlySet<string>
): Promise<string[]> {
  const endpoint =
    assetType === "emoji"
      ? "https://store.line.me/api/search/emoji"
      : "https://store.line.me/api/search/sticker";

  const found: string[] = [];
  for (let offset = 0; offset < 200 && found.length < limit; offset += 20) {
    const url = `${endpoint}?query=${encodeURIComponent(query)}&offset=${offset}&limit=20`;
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) throw new Error(`LINE search API returned HTTP ${res.status}`);
    const data = (await res.json()) as SearchApiResponse;
    const items = data.items ?? [];
    if (items.length === 0) break;
    for (const item of items) {
      const id = String(item.id ?? item.productId ?? "");
      if (!id || existingPackages.has(id) || found.includes(id)) continue;
      found.push(id);
      if (found.length >= limit) break;
    }
  }
  return found;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }

  const query = getFlagValue(args, "--query");
  if (!query) {
    console.error("--query is required");
    usage();
    process.exit(1);
  }

  const rawType = getFlagValue(args, "--type") ?? "sticker";
  if (rawType !== "sticker" && rawType !== "emoji") {
    console.error('--type must be "sticker" or "emoji"');
    process.exit(1);
  }
  const assetType: AssetType = rawType;
  const limit = Math.max(1, Number(getFlagValue(args, "--limit") ?? "10"));
  const writeDrafts = args.includes("--write-drafts");

  const { packageIds } = loadExistingIndex();
  const candidates = await fetchCandidateIds(query, assetType, limit, packageIds);

  console.log(
    `Found ${candidates.length} uncollected ${assetType} package(s) for "${query}" (excluded ${packageIds.size} existing):`
  );
  for (const id of candidates) console.log(`  - ${id}`);

  if (writeDrafts && candidates.length > 0) {
    const outDir = path.join(ROOT, "drafts");
    mkdirSync(outDir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    for (const id of candidates) {
      const skeleton = {
        schema_version: 1,
        type: assetType,
        package_id: id,
        license: "CC0-1.0",
        status: "active",
        items: [],
        _note: `Discovered on ${today} via ingest-diff.ts (--query "${query}"). Populate visually inspected items before moving to data/.`,
      };
      const outPath = path.join(outDir, `${assetType}-${id}.candidate.json`);
      writeFileSync(outPath, canonicalStringify(skeleton), "utf8");
      console.log(`draft -> ${path.relative(ROOT, outPath).replace(/\\/g, "/")}`);
    }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
