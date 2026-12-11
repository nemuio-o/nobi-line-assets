#!/usr/bin/env node
import { pathToFileURL } from "node:url";
// Multilingual (en) coverage reporter, exporter, and translation applier.
//
// Usage:
//   node scripts/i18n-status.ts --report
//   node scripts/i18n-status.ts --export-missing [--limit 100] [--out drafts/missing-en.json]
//   node scripts/i18n-status.ts --apply <translations.json>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalStringify } from "./lib/json.ts";
import { ROOT, discoverPackageEntries } from "./lib/fs.ts";
import { readEntryPackages, writeEntryPackages } from "./lib/store.ts";
import type { PackageRecord } from "./lib/types.ts";

export interface TranslationPatchEntry {
  package_id: string;
  asset_id: string;
  name_en?: string;
  description_en?: string;
}

function usage(): void {
  console.log(
    [
      "Usage: node scripts/i18n-status.ts <command> [options]",
      "",
      "  --report                       Show ja/en coverage across data/",
      "  --export-missing               Export items missing name.en or description.en",
      "    [--limit N]                  Max items to export (default: 100)",
      "    [--out <file>]               Output JSON path (default: drafts/missing-en.json)",
      "  --apply <translations.json>    Apply English translations into data/ package files",
      "  -h, --help                     Show this help message",
    ].join("\n")
  );
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

export function applyTranslationsToPackage(
  pkg: PackageRecord,
  patches: readonly TranslationPatchEntry[]
): number {
  const byItem = new Map<string, TranslationPatchEntry>();
  for (const p of patches) {
    if (p.package_id === pkg.package_id) byItem.set(p.asset_id, p);
  }
  if (byItem.size === 0) return 0;

  let updated = 0;
  for (const item of pkg.items) {
    const patch = byItem.get(item.id);
    if (!patch) continue;
    let changed = false;
    if (patch.name_en && patch.name_en.trim() !== "" && item.name.en !== patch.name_en.trim()) {
      item.name.en = patch.name_en.trim();
      changed = true;
    }
    if (
      patch.description_en &&
      patch.description_en.trim() !== "" &&
      item.description.en !== patch.description_en.trim()
    ) {
      item.description.en = patch.description_en.trim();
      changed = true;
    }
    if (changed) updated++;
  }
  return updated;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }

  const entries = discoverPackageEntries(["data"]);

  if (args.includes("--report")) {
    let total = 0;
    let withNameEn = 0;
    let withDescEn = 0;
    let withBothEn = 0;
    for (const entry of entries) {
      for (const pkg of readEntryPackages(entry)) {
        for (const item of pkg.items) {
          total++;
          const hasName = Boolean(item.name.en);
          const hasDesc = Boolean(item.description.en);
          if (hasName) withNameEn++;
          if (hasDesc) withDescEn++;
          if (hasName && hasDesc) withBothEn++;
        }
      }
    }
    const pct = (n: number): string => (total ? ((n / total) * 100).toFixed(2) : "0.00");
    console.log(
      `Total items:        ${total}\n` +
        `name.en coverage:   ${withNameEn} (${pct(withNameEn)}%)\n` +
        `desc.en coverage:   ${withDescEn} (${pct(withDescEn)}%)\n` +
        `full en coverage:   ${withBothEn} (${pct(withBothEn)}%)`
    );
    return;
  }

  if (args.includes("--export-missing")) {
    const limit = Math.max(1, Number(getFlagValue(args, "--limit") ?? "100"));
    const outArg = getFlagValue(args, "--out") ?? "drafts/missing-en.json";
    const missing: Array<{
      package_id: string;
      asset_id: string;
      name_ja: string;
      description_ja: string;
      name_en: string;
      description_en: string;
    }> = [];

    for (const entry of entries) {
      if (missing.length >= limit) break;
      for (const pkg of readEntryPackages(entry)) {
        for (const item of pkg.items) {
          if (item.name.en && item.description.en) continue;
          missing.push({
            package_id: pkg.package_id,
            asset_id: item.id,
            name_ja: item.name.ja,
            description_ja: item.description.ja,
            name_en: item.name.en ?? "",
            description_en: item.description.en ?? "",
          });
          if (missing.length >= limit) break;
        }
        if (missing.length >= limit) break;
      }
    }

    const outPath = path.resolve(ROOT, outArg);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, canonicalStringify({ items: missing }), "utf8");
    console.log(`Exported ${missing.length} item(s) to ${path.relative(ROOT, outPath)}`);
    return;
  }

  const applyPath = getFlagValue(args, "--apply");
  if (applyPath) {
    const parsed = JSON.parse(readFileSync(path.resolve(process.cwd(), applyPath), "utf8")) as {
      items?: TranslationPatchEntry[];
    };
    const patches = parsed.items ?? [];
    if (patches.length === 0) {
      console.error("No translation entries found in input file.");
      process.exit(1);
    }

    const touchedPackages = new Set(patches.map((p) => p.package_id));
    let totalUpdated = 0;
    let filesUpdated = 0;

    for (const entry of entries) {
      const pkgs = readEntryPackages(entry);
      let entryUpdated = 0;
      for (const pkg of pkgs) {
        if (!touchedPackages.has(pkg.package_id)) continue;
        entryUpdated += applyTranslationsToPackage(pkg, patches);
      }
      if (entryUpdated > 0) {
        writeEntryPackages(entry, pkgs);
        totalUpdated += entryUpdated;
        filesUpdated++;
      }
    }
    console.log(`Applied English translations to ${totalUpdated} item(s) across ${filesUpdated} file(s).`);
    return;
  }

  usage();
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
