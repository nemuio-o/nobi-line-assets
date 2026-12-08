#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";
// Zero-dependency Model Context Protocol (MCP) stdio server for Stamponomy.
//
// Usage:
//   node scripts/mcp-server.ts [--db <path/to/stamponomy.sqlite|stamponomy.jsonl>]
//
// Tools exposed to AI clients:
//   - lookup_asset      Look up a single sticker/emoji by package_id + asset_id
//   - get_package       List all items in a package
//   - search_assets     Full-text and structured filter search (emotion/intent/motif/style)
//   - recommend_assets  Recommend stickers/emojis matching a chat message or mood
//   - dataset_stats     Return dataset size and index backend statistics
import { AssetIndex } from "./lib/search.ts";
import type { AssetType, ReviewStatus } from "./lib/types.ts";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const SERVER_INFO = {
  name: "stamponomy",
  version: "0.20.0",
};

const TOOLS = [
  {
    name: "lookup_asset",
    description:
      "Look up the Japanese meaning, emotion, intent, tags, and description of a LINE sticker or emoji by package_id and asset_id.",
    inputSchema: {
      type: "object",
      properties: {
        package_id: { type: "string", description: "LINE package_id (digits or 24-hex for emoji)" },
        asset_id: { type: "string", description: "LINE item/sticker/emoji ID (digits)" },
        asset_type: { type: "string", enum: ["sticker", "emoji"] },
      },
      required: ["package_id", "asset_id"],
    },
  },
  {
    name: "get_package",
    description: "Retrieve all items belonging to a LINE sticker or emoji package_id.",
    inputSchema: {
      type: "object",
      properties: {
        package_id: { type: "string", description: "LINE package_id" },
        asset_type: { type: "string", enum: ["sticker", "emoji"] },
      },
      required: ["package_id"],
    },
  },
  {
    name: "search_assets",
    description:
      "Search LINE stickers and emojis by Japanese/English query text, emotion, intent, motif, style, or review status.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text search query (Japanese or English)" },
        emotion: { type: "string", description: "Controlled emotion vocabulary (e.g. joy, gratitude, tired)" },
        intent: { type: "string", description: "Controlled intent vocabulary (e.g. greeting, thanks, ok)" },
        motif: { type: "string", description: "Motif filter (e.g. animal, human, food)" },
        style: { type: "string", description: "Style filter (e.g. cute, surreal, polite)" },
        asset_type: { type: "string", enum: ["sticker", "emoji"] },
        has_text: { type: "boolean" },
        review_status: { type: "string", enum: ["draft", "reviewed"] },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
    },
  },
  {
    name: "recommend_assets",
    description:
      "Recommend appropriate LINE stickers or emojis to send in response to a conversational message or desired mood.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "Chat message or situational description" },
        emotion: { type: "string", description: "Optional target emotion" },
        intent: { type: "string", description: "Optional target intent" },
        asset_type: { type: "string", enum: ["sticker", "emoji"] },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      required: ["message"],
    },
  },
  {
    name: "dataset_stats",
    description: "Return total package/record counts and review coverage for the loaded Stamponomy index.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

export async function handleRpcRequest(
  index: AssetIndex,
  req: JsonRpcRequest
): Promise<Record<string, unknown> | null> {
  if (req.method === "notifications/initialized" || req.id === undefined) {
    return null;
  }

  try {
    if (req.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (req.method === "ping") {
      return { jsonrpc: "2.0", id: req.id, result: {} };
    }

    if (req.method === "tools/list") {
      return { jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } };
    }

    if (req.method === "tools/call") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      let payload: unknown;

      switch (name) {
        case "lookup_asset":
          payload = index.lookupAsset(
            String(args.package_id ?? ""),
            String(args.asset_id ?? ""),
            args.asset_type as AssetType | undefined
          );
          break;
        case "get_package":
          payload = index.getPackage(
            String(args.package_id ?? ""),
            args.asset_type as AssetType | undefined
          );
          break;
        case "search_assets":
          payload = index.searchAssets({
            query: typeof args.query === "string" ? args.query : undefined,
            emotion: typeof args.emotion === "string" ? args.emotion : undefined,
            intent: typeof args.intent === "string" ? args.intent : undefined,
            motif: typeof args.motif === "string" ? args.motif : undefined,
            style: typeof args.style === "string" ? args.style : undefined,
            assetType: args.asset_type as AssetType | undefined,
            hasText: typeof args.has_text === "boolean" ? args.has_text : undefined,
            reviewStatus: args.review_status as ReviewStatus | undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          });
          break;
        case "recommend_assets":
          payload = index.recommendAssets({
            message: String(args.message ?? ""),
            emotion: typeof args.emotion === "string" ? args.emotion : undefined,
            intent: typeof args.intent === "string" ? args.intent : undefined,
            assetType: args.asset_type as AssetType | undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          });
          break;
        case "dataset_stats":
          payload = index.getDatasetStats();
          break;
        default:
          return {
            jsonrpc: "2.0",
            id: req.id,
            error: { code: -32601, message: `Unknown tool: ${name}` },
          };
      }

      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      jsonrpc: "2.0",
      id: req.id,
      error: { code: -32603, message },
    };
  }
}

function writeMessage(msg: Record<string, unknown>, framed: boolean): void {
  const body = JSON.stringify(msg);
  if (framed) {
    const bytes = Buffer.byteLength(body, "utf8");
    process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${body}`);
  } else {
    process.stdout.write(`${body}\n`);
  }
}

async function runStdioServer(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node scripts/mcp-server.ts [--db <path/to/stamponomy.sqlite|stamponomy.jsonl>]");
    return;
  }

  const dbIdx = argv.indexOf("--db");
  const dbPath = dbIdx >= 0 ? argv[dbIdx + 1] : undefined;
  const index = await AssetIndex.open(dbPath);

  let buffer = Buffer.alloc(0);

  const processBuffer = async (): Promise<void> => {
    while (buffer.length > 0) {
      const text = buffer.toString("utf8");
      if (text.startsWith("Content-Length:")) {
        const sep = buffer.indexOf("\r\n\r\n");
        if (sep === -1) return;
        const header = buffer.subarray(0, sep).toString("utf8");
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) return;
        const len = Number(match[1]);
        const total = sep + 4 + len;
        if (buffer.length < total) return;
        const raw = buffer.subarray(sep + 4, total).toString("utf8");
        buffer = buffer.subarray(total);
        const req = JSON.parse(raw) as JsonRpcRequest;
        const resp = await handleRpcRequest(index, req);
        if (resp) writeMessage(resp, true);
      } else {
        const nl = buffer.indexOf("\n");
        if (nl === -1) return;
        const line = buffer.subarray(0, nl).toString("utf8").trim();
        buffer = buffer.subarray(nl + 1);
        if (!line) continue;
        const req = JSON.parse(line) as JsonRpcRequest;
        const resp = await handleRpcRequest(index, req);
        if (resp) writeMessage(resp, false);
      }
    }
  };

  process.stdin.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    void processBuffer();
  });
  process.stdin.on("end", () => {
    index.close();
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await runStdioServer();
}
