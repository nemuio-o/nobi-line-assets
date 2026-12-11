import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parsePackageEntry } from "../scripts/lib/fs.ts";
import { canonicalStringify } from "../scripts/lib/json.ts";
import { checkPackage } from "../scripts/lib/records.ts";
import { collectUnsupportedKeywords, validateAgainst } from "../scripts/lib/schema.ts";
import type { JsonSchema } from "../scripts/lib/types.ts";

interface TestSuiteGroup {
  description: string;
  schema: JsonSchema;
  tests: Array<{
    description: string;
    data: unknown;
    valid: boolean;
  }>;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(
  readFileSync(path.join(ROOT, "schema", "package.schema.json"), "utf8")
) as JsonSchema;
const read = <T = unknown>(...p: string[]): T =>
  JSON.parse(readFileSync(path.join(ROOT, ...p), "utf8")) as T;
const list = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(".json"));

test("good fixtures pass schema validation", () => {
  const files = list("test/fixtures/good");
  assert.ok(files.length > 0, "expected good fixtures");
  for (const f of files) {
    const errors = validateAgainst(schema, read("test/fixtures/good", f));
    assert.deepEqual(errors, [], `${f}: ${errors.join("; ")}`);
  }
});

test("bad fixtures fail schema validation", () => {
  const files = list("test/fixtures/bad");
  assert.ok(files.length > 0, "expected bad fixtures");
  for (const f of files) {
    const errors = validateAgainst(schema, read("test/fixtures/bad", f));
    assert.ok(errors.length > 0, `${f} unexpectedly passed schema validation`);
  }
});

test("package-level consistency rules", () => {
  const item = () => ({
    id: "1",
    resource_type: "STATIC" as const,
    name: { ja: "あ" },
    emotion: ["joy"],
    description: { ja: "手を振る" },
    provenance: {
      keyword_source: "human",
      keywords_raw: ["a"],
      captured_at: "2026-10-12",
      description_source: "human",
    },
    review: { status: "draft" } as Record<string, unknown>,
  });
  const base = () => ({
    schema_version: 1,
    type: "sticker",
    package_id: "9000001",
    license: "CC0-1.0",
    status: "active",
    items: [item()],
  });
  const check = (
    rec: unknown,
    typeDir = "stickers",
    packageId = "9000001",
    shard?: string
  ): string[] => checkPackage(schema, rec, { typeDir, packageId, shard });

  assert.deepEqual(check(base()), []);
  assert.deepEqual(check(base(), "stickers", "9000001", "01"), [], "valid 2-char shard");
  assert.ok(
    check(base(), "stickers", "9000001", "99").some((e) => /shard/.test(e)),
    "mismatched shard"
  );
  assert.ok(
    check(base(), "emojis").some((e) => /under emojis/.test(e)),
    "type/dir mismatch"
  );
  assert.ok(
    check(base(), "stickers", "12345").some((e) => /filename/.test(e)),
    "package_id/filename mismatch"
  );

  // 24-hex emoji productId support & sticker rejection
  const hexId = "5ac1bfd5040ab15980c9b435";
  const hexEmoji = base();
  hexEmoji.type = "emoji";
  hexEmoji.package_id = hexId;
  const emojiItem = hexEmoji.items[0]!;
  delete (emojiItem as { resource_type?: string }).resource_type;
  delete (emojiItem.provenance as { keywords_raw?: string[] }).keywords_raw;
  Object.assign(emojiItem, {
    has_text: false,
    motif: ["character"],
    style: ["cute", "minimal"],
  });
  assert.deepEqual(
    check(hexEmoji, "emojis", hexId, "35"),
    [],
    "24-hex emoji with optional fields & omitted keywords_raw"
  );

  const hexSticker = base();
  hexSticker.package_id = hexId;
  assert.ok(
    check(hexSticker, "stickers", hexId).some((e) => /digits only/.test(e)),
    "sticker rejects 24-hex id"
  );

  const noResource = base();
  delete (noResource.items[0]! as { resource_type?: string }).resource_type;
  assert.ok(
    check(noResource).some((e) => /resource_type/.test(e)),
    "sticker missing resource_type"
  );

  const emojiWithResource = base();
  emojiWithResource.type = "emoji";
  assert.ok(check(emojiWithResource, "emojis").some((e) => /must not have resource_type/.test(e)));

  const dup = base();
  dup.items = [item(), item()];
  assert.ok(
    check(dup).some((e) => /duplicate item id/.test(e)),
    "duplicate id"
  );

  const unsorted = base();
  const second = item();
  second.id = "2";
  unsorted.items = [second, item()];
  assert.ok(
    check(unsorted).some((e) => /ascending/.test(e)),
    "unsorted id"
  );

  const reviewedIncomplete = base();
  reviewedIncomplete.items[0]!.review = { status: "reviewed" };
  assert.ok(
    check(reviewedIncomplete).some((e) => /requires reviewed_by/.test(e)),
    "review missing fields"
  );

  const draftWithReviewer = base();
  draftWithReviewer.items[0]!.review = { status: "draft", reviewed_by: "@x" };
  assert.ok(
    check(draftWithReviewer).some((e) => /must not set/.test(e)),
    "draft with reviewer"
  );

  const dump = base();
  dump.items[0]!.description = { ja: "a" };
  assert.ok(
    check(dump).some((e) => /keyword dump/.test(e)),
    "keyword dump"
  );
});

test("JSON-Schema-Test-Suite subset", () => {
  const suite = read<TestSuiteGroup[]>("test/json-schema-test-suite", "keywords.json");
  for (const group of suite) {
    for (const t of group.tests) {
      const errors = validateAgainst(group.schema, t.data);
      assert.equal(
        errors.length === 0,
        t.valid,
        `${group.description} / ${t.description}: ${errors.join("; ")}`
      );
    }
  }
});

test("parsePackageEntry supports flat and sharded layouts", () => {
  assert.deepEqual(parsePackageEntry(["data", "stickers", "9000001.json"]), {
    file: "data/stickers/9000001.json",
    typeDir: "stickers",
    packageId: "9000001",
  });
  assert.deepEqual(parsePackageEntry(["data", "stickers", "01", "9000001.json"]), {
    file: "data/stickers/01/9000001.json",
    typeDir: "stickers",
    shard: "01",
    packageId: "9000001",
  });
  assert.deepEqual(
    parsePackageEntry(["data", "emojis", "35", "5ac1bfd5040ab15980c9b435.json"]),
    {
      file: "data/emojis/35/5ac1bfd5040ab15980c9b435.json",
      typeDir: "emojis",
      shard: "35",
      packageId: "5ac1bfd5040ab15980c9b435",
    }
  );
  assert.deepEqual(parsePackageEntry(["examples", "emojis", "9000002.json"]), {
    file: "examples/emojis/9000002.json",
    typeDir: "emojis",
    packageId: "9000002",
  });
  assert.equal(parsePackageEntry(["drafts", "stickers", "9000001.json"]), null);
  assert.equal(parsePackageEntry(["data", "themes", "9000001.json"]), null);
  assert.equal(parsePackageEntry(["data", "stickers", "001", "9000001.json"]), null);
  assert.equal(parsePackageEntry(["data", "stickers", "01", "9000001.txt"]), null);
  assert.deepEqual(parsePackageEntry(["data", "stickers", "001.jsonl"]), {
    file: "data/stickers/001.jsonl",
    typeDir: "stickers",
    shard: "001",
    format: "jsonl",
  });
  assert.deepEqual(parsePackageEntry(["data", "emojis", "35.jsonl"]), {
    file: "data/emojis/35.jsonl",
    typeDir: "emojis",
    shard: "35",
    format: "jsonl",
  });
  assert.equal(parsePackageEntry(["data", "stickers", "01.jsonl"]), null);
});

test("collectUnsupportedKeywords detects unsupported schema constructs", () => {
  assert.deepEqual(collectUnsupportedKeywords(schema), []);

  const badSchema = {
    type: "object",
    additionalProperties: { type: "string" },
    properties: {
      count: { type: "integer", minimum: 1 },
    },
    items: { type: "unknownType" },
    $defs: {
      extra: { maxLength: 10 },
    },
    allOf: [{ format: "date" }],
  };
  const issues = collectUnsupportedKeywords(badSchema);
  assert.ok(issues.some((e) => e.includes('"additionalProperties" only supports a boolean')));
  assert.ok(issues.some((e) => e.includes('unsupported keyword "minimum"')));
  assert.ok(issues.some((e) => e.includes('unknown type "unknownType"')));
  assert.ok(issues.some((e) => e.includes('unsupported keyword "maxLength"')));
  assert.ok(issues.some((e) => e.includes('unsupported keyword "format"')));
});

test("canonicalStringify sorts keys recursively with LF and trailing newline", () => {
  const input = {
    z: 1,
    a: { d: true, b: [3, 1, { y: "hi", x: "lo" }] },
  };
  const expected =
    '{\n  "a": {\n    "b": [\n      3,\n      1,\n      {\n        "x": "lo",\n        "y": "hi"\n      }\n    ],\n    "d": true\n  },\n  "z": 1\n}\n';
  assert.equal(canonicalStringify(input), expected);
});
