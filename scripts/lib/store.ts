// Unified reader/writer for both sharded .jsonl files (1 canonical package per line)
// and single-package .json files (e.g. examples/).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT, numCompare } from "./fs.ts";
import { canonicalLine, canonicalStringify } from "./json.ts";
import type { PackageEntry, PackageRecord } from "./types.ts";

export function isJsonlEntry(entry: PackageEntry): boolean {
  return entry.format === "jsonl" || entry.file.endsWith(".jsonl");
}

export function readEntryPackages(
  entry: PackageEntry,
  rootDir: string = ROOT
): PackageRecord[] {
  const fullPath = path.join(rootDir, entry.file);
  if (!existsSync(fullPath)) return [];
  const raw = readFileSync(fullPath, "utf8");
  if (!isJsonlEntry(entry)) {
    return [JSON.parse(raw) as PackageRecord];
  }
  const out: PackageRecord[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    out.push(JSON.parse(trimmed) as PackageRecord);
  }
  return out;
}

export function serializeShardJsonl(packages: readonly PackageRecord[]): string {
  if (packages.length === 0) return "";
  const sorted = [...packages].sort((a, b) => numCompare(a.package_id, b.package_id));
  return sorted.map((pkg) => canonicalLine(pkg)).join("\n") + "\n";
}

export function writeEntryPackages(
  entry: PackageEntry,
  packages: readonly PackageRecord[],
  rootDir: string = ROOT
): void {
  const fullPath = path.join(rootDir, entry.file);
  if (!isJsonlEntry(entry)) {
    if (packages.length === 0) {
      rmSync(fullPath, { force: true });
      return;
    }
    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, canonicalStringify(packages[0]), "utf8");
    return;
  }
  if (packages.length === 0) {
    rmSync(fullPath, { force: true });
    return;
  }
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, serializeShardJsonl(packages), "utf8");
}
