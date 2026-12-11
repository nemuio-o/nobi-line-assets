import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DataRoot, PackageEntry, TypeDir } from "./types.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ROOTS: readonly DataRoot[] = ["data", "examples"];
export const TYPE_DIRS: readonly TypeDir[] = ["stickers", "emojis"];

function isDataRoot(value: string | undefined): value is DataRoot {
  return value === "data" || value === "examples";
}

function isTypeDir(value: string | undefined): value is TypeDir {
  return value === "stickers" || value === "emojis";
}

export function packageShardName(typeDir: TypeDir, packageId: string): string {
  return typeDir === "stickers"
    ? packageId.padStart(3, "0").slice(-3)
    : packageId.padStart(2, "0").slice(-2);
}

export function packageShardRelPath(typeDir: TypeDir, packageId: string): string {
  return `data/${typeDir}/${packageShardName(typeDir, packageId)}.jsonl`;
}

export function listJsonFiles(dir: string, base: string = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listJsonFiles(full, base));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      out.push(path.relative(base, full));
    }
  }
  return out.sort();
}

export function listDataFiles(dir: string, base: string = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listDataFiles(full, base));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".json") || entry.name.endsWith(".jsonl"))
    ) {
      out.push(path.relative(base, full));
    }
  }
  return out.sort();
}

export function parsePackageEntry(parts: readonly string[]): PackageEntry | null {
  const [root, typeDir, third, fourth] = parts;
  if (!isDataRoot(root) || !isTypeDir(typeDir)) return null;
  if (parts.length === 3 && third !== undefined && third.endsWith(".json")) {
    return {
      file: parts.join("/"),
      typeDir,
      packageId: path.basename(third, ".json"),
    };
  }
  if (parts.length === 3 && third !== undefined && third.endsWith(".jsonl")) {
    const stem = path.basename(third, ".jsonl");
    const validShard =
      typeDir === "stickers" ? /^[0-9]{3}$/.test(stem) : /^[0-9a-f]{2}$/.test(stem);
    if (validShard) {
      return {
        file: parts.join("/"),
        typeDir,
        shard: stem,
        format: "jsonl",
      };
    }
    return null;
  }
  if (
    parts.length === 4 &&
    third !== undefined &&
    /^[0-9a-f]{2}$/.test(third) &&
    fourth !== undefined &&
    fourth.endsWith(".json")
  ) {
    return {
      file: parts.join("/"),
      typeDir,
      shard: third,
      packageId: path.basename(fourth, ".json"),
    };
  }
  return null;
}

export function discoverAll(
  rootDir: string,
  roots: readonly DataRoot[] = ROOTS
): PackageEntry[] {
  const out: PackageEntry[] = [];
  for (const root of roots) {
    for (const typeDir of TYPE_DIRS) {
      for (const rel of listDataFiles(path.join(rootDir, root, typeDir))) {
        const parts = [root, typeDir, ...rel.split(path.sep)];
        const entry = parsePackageEntry(parts);
        if (entry) out.push(entry);
      }
    }
  }
  return out;
}

export function discoverPackageEntries(roots: readonly DataRoot[] = ROOTS): PackageEntry[] {
  return discoverAll(ROOT, roots);
}

export function toEntry(rootDir: string, arg: string): PackageEntry | null {
  const rel = path.relative(rootDir, path.resolve(rootDir, arg)).split(path.sep);
  return parsePackageEntry(rel);
}

export function toPackageEntry(arg: string): PackageEntry | null {
  return toEntry(ROOT, arg);
}

export function numCompare(a: string, b: string): number {
  const an = /^\d+$/.test(a) ? BigInt(a) : null;
  const bn = /^\d+$/.test(b) ? BigInt(b) : null;
  if (an !== null && bn !== null) return an < bn ? -1 : an > bn ? 1 : 0;
  return a < b ? -1 : a > b ? 1 : 0;
}
