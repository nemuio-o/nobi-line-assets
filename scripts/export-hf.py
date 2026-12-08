#!/usr/bin/env python3
"""Exports Stamponomy JSONL artifacts into Hugging Face Datasets Parquet format
with an auto-generated Dataset Card (README.md), and optionally uploads to HF Hub.

Usage:
  py scripts/export-hf.py [--in dist/stamponomy.jsonl] [--out dist/hf]
  py scripts/export-hf.py --upload --repo nemuio-o/stamponomy
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import shutil
import sys
from pathlib import Path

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
-- DuckDB から Parquet を直接クエリ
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
    parser.add_argument("--in", dest="in_path", default="dist/stamponomy.jsonl", help="Input JSONL path")
    parser.add_argument("--out", dest="out_dir", default="dist/hf", help="Output directory")
    parser.add_argument("--repo", default=os.environ.get("HF_DATASET_REPO", "nemuio-o/stamponomy"), help="HF dataset repo ID")
    parser.add_argument("--shard-rows", type=int, default=250_000, help="Max rows per Parquet shard")
    parser.add_argument("--include-sqlite-gz", action="store_true", help="Also bundle gzip-compressed stamponomy.sqlite.gz")
    parser.add_argument("--upload", action="store_true", help="Upload exported folder to Hugging Face Hub")
    args = parser.parse_args()

    try:
        sys.modules.setdefault("pandas", None)  # type: ignore[arg-type]
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError:
        print("pyarrow is required. Install with: py -m pip install pyarrow huggingface_hub", file=sys.stderr)
        return 1

    in_path = (ROOT / args.in_path).resolve()
    if not in_path.exists():
        print(f"Input JSONL not found: {in_path}. Run `npm run build:sqlite` first.", file=sys.stderr)
        return 1

    out_dir = (ROOT / args.out_dir).resolve()
    data_dir = out_dir / "data"
    if data_dir.exists():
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

    rows: list[dict] = []
    with in_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rows.append(flatten_record(json.loads(line)))

    total_rows = len(rows)
    shard_size = max(1, args.shard_rows)
    num_shards = max(1, (total_rows + shard_size - 1) // shard_size)
    total_parquet_bytes = 0

    for idx in range(num_shards):
        chunk = rows[idx * shard_size : (idx + 1) * shard_size]
        table = pa.Table.from_pylist(chunk, schema=schema)
        shard_path = data_dir / f"train-{idx:05d}-of-{num_shards:05d}.parquet"
        pq.write_table(table, shard_path, compression="zstd")
        total_parquet_bytes += shard_path.stat().st_size

    stats_path = ROOT / "stats.json"
    stats = json.loads(stats_path.read_text(encoding="utf-8")) if stats_path.exists() else {}
    if stats_path.exists():
        shutil.copy2(stats_path, out_dir / "stats.json")

    manifest_path = in_path.parent / "manifest.json"
    if manifest_path.exists():
        shutil.copy2(manifest_path, out_dir / "manifest.json")

    if args.include_sqlite_gz:
        sqlite_path = in_path.parent / "stamponomy.sqlite"
        if sqlite_path.exists():
            gz_path = out_dir / "stamponomy.sqlite.gz"
            with sqlite_path.open("rb") as src, gzip.open(gz_path, "wb", compresslevel=6) as dst:
                shutil.copyfileobj(src, dst)
            print(f"Bundled {gz_path.name} ({gz_path.stat().st_size:,} bytes)")

    write_dataset_card(out_dir, args.repo, total_rows, stats)
    print(
        f"Exported {total_rows:,} row(s) into {num_shards} Parquet shard(s) "
        f"({total_parquet_bytes:,} bytes, zstd) at {out_dir}"
    )

    if args.upload:
        try:
            from huggingface_hub import HfApi
        except ImportError:
            print("huggingface_hub is required for --upload.", file=sys.stderr)
            return 1

        token = os.environ.get("HF_TOKEN")
        api = HfApi(token=token)
        api.create_repo(repo_id=args.repo, repo_type="dataset", exist_ok=True)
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
