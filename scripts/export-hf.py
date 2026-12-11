#!/usr/bin/env python3
"""Streaming exporter for Stamponomy JSONL(.zst) -> Hugging Face Datasets Parquet.

Streams input chunk-by-chunk (never loads all rows into RAM) so 1M-5M+ records
export smoothly. Supports both full export and append-only daily batch upload
using Hugging Face `data_files` glob patterns + `CommitOperationAdd`.

Usage:
  python scripts/export-hf.py [--in dist/stamponomy.jsonl] [--out dist/hf]
  python scripts/export-hf.py --upload --repo nemuio-o/stamponomy
  python scripts/export-hf.py --append-batch 2026-12-10 --in batch.jsonl --upload
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import shutil
import sys
from pathlib import Path
from typing import Iterator

ROOT = Path(__file__).resolve().parent.parent


def size_category(n: int) -> str:
    if n < 1_000:
        return "n<1K"
    if n < 10_000:
        return "1K<n<10K"
    if n < 100_000:
        return "10K<n<100K"
    if n < 1_000_000:
        return "100K<n<1M"
    if n < 10_000_000:
        return "1M<n<10M"
    return "10M<n<100M"


def flatten_record(r: dict) -> dict:
    name = r.get("name") or {}
    desc = r.get("description") or {}
    prov = r.get("provenance") or {}
    rev = r.get("review") or {}
    ctx = r.get("package_context") or {}
    ctx_sum = ctx.get("summary") or {}

    return {
        "asset_type": r.get("asset_type", ""),
        "package_id": str(r.get("package_id", "")),
        "package_status": r.get("package_status", ""),
        "asset_id": str(r.get("asset_id", "")),
        "resource_type": r.get("resource_type"),
        "name_ja": name.get("ja", ""),
        "name_en": name.get("en"),
        "description_ja": desc.get("ja", ""),
        "description_en": desc.get("en"),
        "emotion": list(r.get("emotion") or []),
        "intent": list(r.get("intent") or []),
        "tags": list(r.get("tags") or []),
        "has_text": r.get("has_text"),
        "text_ja": r.get("text_ja"),
        "motif": list(r.get("motif") or []),
        "style": list(r.get("style") or []),
        "package_tone": ctx.get("tone"),
        "package_audience": list(ctx.get("audience") or []),
        "package_dialect": ctx.get("dialect"),
        "package_summary_ja": ctx_sum.get("ja"),
        "keyword_source": prov.get("keyword_source", ""),
        "keywords_raw": list(prov.get("keywords_raw") or []),
        "captured_at": prov.get("captured_at", ""),
        "description_source": prov.get("description_source", ""),
        "review_status": rev.get("status", "draft"),
        "reviewed_by": rev.get("reviewed_by"),
        "reviewed_at": rev.get("reviewed_at"),
    }


def iter_jsonl_records(in_path: Path) -> Iterator[dict]:
    if in_path.suffix == ".zst":
        try:
            import zstandard as zstd  # type: ignore
        except ImportError as exc:
            raise RuntimeError(
                "zstandard package is required to read .zst input (or pass uncompressed .jsonl)"
            ) from exc
        with in_path.open("rb") as raw_f:
            dctx = zstd.ZstdDecompressor()
            with dctx.stream_reader(raw_f) as reader:
                import io
                text_stream = io.TextIOWrapper(reader, encoding="utf-8")
                for line in text_stream:
                    line = line.strip()
                    if line:
                        yield flatten_record(json.loads(line))
        return

    with in_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                yield flatten_record(json.loads(line))


def write_dataset_card(out_dir: Path, repo_id: str, total_rows: int, stats: dict) -> None:
    packages = stats.get("packages", 0)
    updated_at = stats.get("updated_at", "")
    cov = stats.get("coverage", {})
    target_display = cov.get("target_display", "")
    cat_display = cov.get("line_catalog_display", "")

    card = f"""---
license: cc0-1.0
language:
- ja
task_categories:
- text-classification
- feature-extraction
tags:
- line-stickers
- line-emoji
- japanese
- emotion
- intent
- stamponomy
pretty_name: Stamponomy — Open Taxonomy for LINE Stickers & Emojis
size_categories:
- {size_category(total_rows)}
configs:
- config_name: default
  data_files:
  - split: train
    path: data/train-*.parquet
---

# Stamponomy Dataset

LINE スタンプ・絵文字の表情・動作・感情・対話意図を日本語で構造化した **CC0-1.0** のオープン・メタデータセットです。  
画像ファイルや LINE 公式名称・公式説明文は一切含みません。

- **コード・スキーマ・MCP サーバー**: [GitHub (nemuio-o/stamponomy)](https://github.com/nemuio-o/stamponomy)
- **収録規模**: **{packages:,} パッケージ / {total_rows:,} レコード**（更新日: {updated_at}）
- **網羅率**: 主要目標 {target_display} / LINE ストア全体推定 {cat_display}

## Quick Start (Python / DuckDB)

```python
from datasets import load_dataset

ds = load_dataset("{repo_id}", split="train")
print(ds[0])
```

```sql
-- DuckDB 2.0 から Parquet を直接クエリ
SELECT package_id, asset_id, name_ja, description_ja, emotion, intent
FROM 'hf://datasets/{repo_id}/data/train-*.parquet'
WHERE list_contains(intent, 'thanks')
LIMIT 10;
```

## License

- Data: **CC0-1.0** (Public Domain Dedication)
"""
    (out_dir / "README.md").write_text(card, encoding="utf-8", newline="\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Export Stamponomy to Hugging Face Parquet dataset")
    parser.add_argument("--in", dest="in_path", default="dist/stamponomy.jsonl", help="Input JSONL(.zst) path")
    parser.add_argument("--out", dest="out_dir", default="dist/hf", help="Output directory")
    parser.add_argument("--repo", default=os.environ.get("HF_DATASET_REPO", "nemuio-o/stamponomy"), help="HF dataset repo ID")
    parser.add_argument("--shard-rows", type=int, default=250_000, help="Max rows per Parquet shard")
    parser.add_argument("--row-group-size", type=int, default=122_880, help="Parquet row group size")
    parser.add_argument("--append-batch", default=None, help="Write append-only batch shard(s) named train-<tag>-NNNN.parquet")
    parser.add_argument("--include-sqlite-gz", action="store_true", help="Also bundle compressed SQLite")
    parser.add_argument("--upload", action="store_true", help="Upload exported folder or append-only shards to Hugging Face Hub")
    args = parser.parse_args()

    try:
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError:
        print("pyarrow is required. Install with: python -m pip install pyarrow huggingface_hub", file=sys.stderr)
        return 1

    in_path = (ROOT / args.in_path).resolve()
    if not in_path.exists():
        print(f"Input JSONL not found: {in_path}. Run `npm run build:sqlite` first.", file=sys.stderr)
        return 1

    out_dir = (ROOT / args.out_dir).resolve()
    data_dir = out_dir / "data"
    if not args.append_batch and data_dir.exists():
        shutil.rmtree(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)

    schema = pa.schema([
        ("asset_type", pa.string()),
        ("package_id", pa.string()),
        ("package_status", pa.string()),
        ("asset_id", pa.string()),
        ("resource_type", pa.string()),
        ("name_ja", pa.string()),
        ("name_en", pa.string()),
        ("description_ja", pa.string()),
        ("description_en", pa.string()),
        ("emotion", pa.list_(pa.string())),
        ("intent", pa.list_(pa.string())),
        ("tags", pa.list_(pa.string())),
        ("has_text", pa.bool_()),
        ("text_ja", pa.string()),
        ("motif", pa.list_(pa.string())),
        ("style", pa.list_(pa.string())),
        ("package_tone", pa.string()),
        ("package_audience", pa.list_(pa.string())),
        ("package_dialect", pa.string()),
        ("package_summary_ja", pa.string()),
        ("keyword_source", pa.string()),
        ("keywords_raw", pa.list_(pa.string())),
        ("captured_at", pa.string()),
        ("description_source", pa.string()),
        ("review_status", pa.string()),
        ("reviewed_by", pa.string()),
        ("reviewed_at", pa.string()),
    ])

    shard_size = max(1, args.shard_rows)
    row_group_size = max(2048, args.row_group_size)
    written_shards: list[Path] = []
    total_rows = 0
    total_parquet_bytes = 0
    chunk: list[dict] = []

    def flush_chunk(shard_idx: int) -> None:
        nonlocal total_parquet_bytes
        if not chunk:
            return
        table = pa.Table.from_pylist(chunk, schema=schema)
        name = (
            f"train-{args.append_batch}-{shard_idx:04d}.parquet"
            if args.append_batch
            else f"train-{shard_idx:05d}.parquet"
        )
        shard_path = data_dir / name
        pq.write_table(
            table,
            shard_path,
            compression="zstd",
            row_group_size=row_group_size,
            write_page_index=True,
        )
        written_shards.append(shard_path)
        total_parquet_bytes += shard_path.stat().st_size
        chunk.clear()

    shard_idx = 0
    for rec in iter_jsonl_records(in_path):
        chunk.append(rec)
        total_rows += 1
        if len(chunk) >= shard_size:
            flush_chunk(shard_idx)
            shard_idx += 1
    flush_chunk(shard_idx)

    stats_path = ROOT / "stats.json"
    stats = json.loads(stats_path.read_text(encoding="utf-8")) if stats_path.exists() else {}

    if not args.append_batch:
        if stats_path.exists():
            shutil.copy2(stats_path, out_dir / "stats.json")
        manifest_path = in_path.parent / "manifest.json"
        if manifest_path.exists():
            shutil.copy2(manifest_path, out_dir / "manifest.json")
        if args.include_sqlite_gz:
            sqlite_zst = in_path.parent / "stamponomy.sqlite.zst"
            sqlite_path = in_path.parent / "stamponomy.sqlite"
            if sqlite_zst.exists():
                shutil.copy2(sqlite_zst, out_dir / "stamponomy.sqlite.zst")
                print(f"Bundled {sqlite_zst.name} ({sqlite_zst.stat().st_size:,} bytes)")
            elif sqlite_path.exists():
                gz_path = out_dir / "stamponomy.sqlite.gz"
                with sqlite_path.open("rb") as src, gzip.open(gz_path, "wb", compresslevel=6) as dst:
                    shutil.copyfileobj(src, dst)
                print(f"Bundled {gz_path.name} ({gz_path.stat().st_size:,} bytes)")
        write_dataset_card(out_dir, args.repo, total_rows, stats)

    print(
        f"Exported {total_rows:,} row(s) into {len(written_shards)} Parquet shard(s) "
        f"({total_parquet_bytes:,} bytes, zstd, page_index) at {out_dir}"
    )

    if args.upload:
        try:
            from huggingface_hub import CommitOperationAdd, HfApi
        except ImportError:
            print("huggingface_hub is required for --upload.", file=sys.stderr)
            return 1

        token = os.environ.get("HF_TOKEN")
        api = HfApi(token=token)
        api.create_repo(repo_id=args.repo, repo_type="dataset", exist_ok=True)
        if args.append_batch:
            ops = [
                CommitOperationAdd(
                    path_in_repo=f"data/{shard_path.name}",
                    path_or_fileobj=str(shard_path),
                )
                for shard_path in written_shards
            ]
            api.create_commit(
                repo_id=args.repo,
                repo_type="dataset",
                operations=ops,
                commit_message=f"Append batch {args.append_batch} ({total_rows:,} records)",
            )
        else:
            api.upload_folder(
                folder_path=str(out_dir),
                repo_id=args.repo,
                repo_type="dataset",
                commit_message=f"Sync Stamponomy dataset ({total_rows:,} records)",
            )
        print(f"Uploaded to https://huggingface.co/datasets/{args.repo}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
