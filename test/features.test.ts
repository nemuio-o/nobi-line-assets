import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateAgainst } from "../scripts/lib/schema.ts";
import { AssetIndex } from "../scripts/lib/search.ts";
import { handleRpcRequest } from "../scripts/mcp-server.ts";
import { applyReviewStatus } from "../scripts/review.ts";
import { applyTranslationsToPackage } from "../scripts/i18n-status.ts";
import type { BuildRecord, JsonSchema, PackageRecord } from "../scripts/lib/types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(
  readFileSync(path.join(ROOT, "schema", "package.schema.json"), "utf8")
) as JsonSchema;

function samplePackage(): PackageRecord {
  return {
    schema_version: 1,
    type: "sticker",
    package_id: "9999999",
    license: "CC0-1.0",
    status: "active",
    context: {
      tone: "polite",
      audience: ["work", "friends"],
      dialect: "標準語",
      summary: { ja: "丁寧な日常あいさつ中心のスタンプセット" },
    },
    items: [
      {
        id: "1001",
        resource_type: "STATIC",
        name: { ja: "手を振るあいさつ" },
        emotion: ["joy"],
        intent: ["greeting"],
        tags: ["おはよう", "あいさつ"],
        description: { ja: "笑顔で片手を振って明るくあいさつしている。" },
        provenance: {
          keyword_source: "line",
          keywords_raw: [],
          captured_at: "2026-12-08",
          description_source: "vision",
        },
        review: { status: "draft" },
      },
      {
        id: "1002",
        resource_type: "STATIC",
        name: { ja: "深々とお礼" },
        emotion: ["gratitude"],
        intent: ["thanks"],
        tags: ["ありがとう", "感謝"],
        description: { ja: "頭を下げて丁寧に感謝を伝えている。" },
        provenance: {
          keyword_source: "line",
          keywords_raw: [],
          captured_at: "2026-12-08",
          description_source: "vision",
        },
        review: { status: "draft" },
      },
    ],
  };
}

test("package-level context metadata validates cleanly against schema", () => {
  const pkg = samplePackage();
  assert.deepEqual(validateAgainst(schema, pkg), []);

  const invalid = samplePackage();
  (invalid.context as unknown as Record<string, unknown>).tone = "invalid-tone";
  assert.ok(validateAgainst(schema, invalid).length > 0);
});

test("review CLI helpers promote and revert items cleanly", () => {
  const pkg = samplePackage();
  const approved = applyReviewStatus(pkg, "approve", {
    by: "@tester",
    date: "2026-12-09",
    itemIds: new Set(["1001"]),
  });
  assert.equal(approved, 1);
  assert.deepEqual(pkg.items[0]!.review, {
    status: "reviewed",
    reviewed_by: "@tester",
    reviewed_at: "2026-12-09",
  });
  assert.deepEqual(pkg.items[1]!.review, { status: "draft" });

  const reverted = applyReviewStatus(pkg, "revert", {});
  assert.equal(reverted, 1);
  assert.deepEqual(pkg.items[0]!.review, { status: "draft" });
});

test("i18n helper applies English translations to matching items", () => {
  const pkg = samplePackage();
  const updated = applyTranslationsToPackage(pkg, [
    {
      package_id: "9999999",
      asset_id: "1001",
      name_en: "Waving hello",
      description_en: "Smiling and waving one hand in a bright greeting.",
    },
  ]);
  assert.equal(updated, 1);
  assert.equal(pkg.items[0]!.name.en, "Waving hello");
  assert.equal(pkg.items[0]!.description.en, "Smiling and waving one hand in a bright greeting.");
  assert.equal(pkg.items[1]!.name.en, undefined);
});

test("AssetIndex and MCP server handle lookup, search, recommend, and stats", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "stamponomy-test-"));
  const jsonlPath = path.join(tmpDir, "test.jsonl");
  const records: BuildRecord[] = [
    {
      asset_type: "sticker",
      package_id: "9999999",
      package_status: "active",
      asset_id: "1001",
      resource_type: "STATIC",
      name: { ja: "手を振るあいさつ" },
      emotion: ["joy"],
      intent: ["greeting"],
      tags: ["おはよう", "あいさつ"],
      description: { ja: "笑顔で片手を振って明るくあいさつしている。" },
      review: { status: "reviewed", reviewed_by: "@tester", reviewed_at: "2026-12-09" },
    },
    {
      asset_type: "sticker",
      package_id: "9999999",
      package_status: "active",
      asset_id: "1002",
      resource_type: "STATIC",
      name: { ja: "深々とお礼" },
      emotion: ["gratitude"],
      intent: ["thanks"],
      tags: ["ありがとう", "感謝"],
      description: { ja: "頭を下げて丁寧に感謝を伝えている。" },
      review: { status: "draft" },
    },
  ];
  writeFileSync(jsonlPath, records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const index = await AssetIndex.open(jsonlPath);
  try {
    assert.equal(index.lookupAsset("9999999", "1001")?.name?.ja, "手を振るあいさつ");
    assert.equal(index.getPackage("9999999").length, 2);
    assert.equal(index.searchAssets({ query: "感謝" }).length, 1);
    assert.equal(index.searchAssets({ emotion: "joy" }).length, 1);

    const recs = index.recommendAssets({ message: "ありがとう！助かったよ", limit: 5 });
    assert.ok(recs.length >= 1);
    assert.equal(recs[0]!.asset.asset_id, "1002");

    const initResp = await handleRpcRequest(index, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });
    assert.ok(initResp && "result" in initResp);

    const listResp = await handleRpcRequest(index, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = ((listResp?.result as { tools: unknown[] })?.tools ?? []);
    assert.equal(tools.length, 5);

    const callResp = await handleRpcRequest(index, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "lookup_asset", arguments: { package_id: "9999999", asset_id: "1001" } },
    });
    const text = (callResp?.result as { content: Array<{ text: string }> })?.content[0]?.text ?? "";
    assert.ok(text.includes("手を振るあいさつ"));
  } finally {
    index.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
