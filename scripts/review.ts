#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from "node:url";
// Review workflow CLI for promoting `draft` items to `reviewed` (or reverting).
//
// Usage:
//   node scripts/review.ts --summary
//   node scripts/review.ts --list-drafts [--limit 20]
//   node scripts/review.ts --approve <packageId> --by @handle [--date YYYY-MM-DD] [--items id1,id2]
//   node scripts/review.ts --revert <packageId> [--items id1,id2]
import { discoverPackageEntries } from "./lib/fs.ts";
import { readEntryPackages, writeEntryPackages } from "./lib/store.ts";
import type { PackageRecord } from "./lib/types.ts";

function usage(): void {
  console.log(
    [
      "Usage: node scripts/review.ts <command> [options]",
      "",
      "Commands:",
      "  --summary                           Show reviewed/draft counts across data/",
      "  --list-drafts [--limit N]           List packages containing draft items",
      "  --approve <packageId> --by @handle  Promote items in package to reviewed",
      "    [--date YYYY-MM-DD]               Review date (default: today UTC)",
      "    [--items id1,id2]                 Promote only specific item IDs",
      "  --revert <packageId>                Revert reviewed items back to draft",
      "    [--items id1,id2]                 Revert only specific item IDs",
      "  -h, --help                          Show this help message",
    ].join("\n")
  );
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

export function applyReviewStatus(
  pkg: PackageRecord,
  mode: "approve" | "revert",
  opts: { by?: string; date?: string; itemIds?: ReadonlySet<string> }
): number {
  let updated = 0;
  for (const item of pkg.items) {
    if (opts.itemIds && !opts.itemIds.has(item.id)) continue;
    if (mode === "approve") {
      if (!opts.by) throw new Error("--by <@handle> is required for --approve");
      const date = opts.date ?? new Date().toISOString().slice(0, 10);
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)) {
        throw new Error(`Invalid date format "${date}" (expected YYYY-MM-DD)`);
      }
      if (
        item.review.status !== "reviewed" ||
        item.review.reviewed_by !== opts.by ||
        item.review.reviewed_at !== date
      ) {
        item.review = { status: "reviewed", reviewed_by: opts.by, reviewed_at: date };
        updated++;
      }
    } else {
      if (item.review.status !== "draft" || item.review.reviewed_by || item.review.reviewed_at) {
        item.review = { status: "draft" };
        updated++;
      }
    }
  }
  return updated;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }

  const dataEntries = discoverPackageEntries(["data"]);

  if (args.includes("--summary")) {
    let totalPackages = 0;
    let fullyReviewedPackages = 0;
    let reviewedItems = 0;
    let draftItems = 0;
    for (const entry of dataEntries) {
      for (const pkg of readEntryPackages(entry)) {
        totalPackages++;
        let pkgDraft = 0;
        for (const item of pkg.items) {
          if (item.review.status === "reviewed") reviewedItems++;
          else {
            draftItems++;
            pkgDraft++;
          }
        }
        if (pkgDraft === 0) fullyReviewedPackages++;
      }
    }
    const totalItems = reviewedItems + draftItems;
    const pct = totalItems ? ((reviewedItems / totalItems) * 100).toFixed(2) : "0.00";
    console.log(
      `Packages: ${totalPackages} (${fullyReviewedPackages} fully reviewed)\n` +
        `Items:    ${totalItems} (${reviewedItems} reviewed [${pct}%], ${draftItems} draft)`
    );
    return;
  }

  if (args.includes("--list-drafts")) {
    const limit = Number(getFlagValue(args, "--limit") ?? "20");
    const rows: Array<{ file: string; packageId: string; draft: number; total: number }> = [];
    for (const entry of dataEntries) {
      for (const pkg of readEntryPackages(entry)) {
        const draft = pkg.items.filter((i) => i.review.status !== "reviewed").length;
        if (draft > 0) {
          rows.push({ file: entry.file, packageId: pkg.package_id, draft, total: pkg.items.length });
        }
        if (rows.length >= limit) break;
      }
      if (rows.length >= limit) break;
    }
    for (const r of rows) {
      console.log(`${r.packageId}\t${r.draft}/${r.total} draft\t${r.file}`);
    }
    if (rows.length === 0) console.log("No draft packages remaining.");
    return;
  }

  const approveId = getFlagValue(args, "--approve");
  const revertId = getFlagValue(args, "--revert");
  const targetId = approveId ?? revertId;
  if (!targetId) {
    usage();
    process.exit(1);
  }

  let matchedEntry = null;
  let matchedPackages: PackageRecord[] = [];
  let targetPkg: PackageRecord | null = null;
  for (const entry of dataEntries) {
    const pkgs = readEntryPackages(entry);
    const found = pkgs.find((p) => p.package_id === targetId);
    if (found) {
      matchedEntry = entry;
      matchedPackages = pkgs;
      targetPkg = found;
      break;
    }
  }
  if (!matchedEntry || !targetPkg) {
    console.error(`Package "${targetId}" not found under data/.`);
    process.exit(1);
  }

  const itemsArg = getFlagValue(args, "--items");
  const itemIds = itemsArg
    ? new Set(
        itemsArg
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      )
    : undefined;

  const count = applyReviewStatus(targetPkg, approveId ? "approve" : "revert", {
    by: getFlagValue(args, "--by"),
    date: getFlagValue(args, "--date"),
    itemIds,
  });

  writeEntryPackages(matchedEntry, matchedPackages);
  console.log(
    `${approveId ? "Approved" : "Reverted"} ${count} item(s) in ${matchedEntry.file}.`
  );
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
