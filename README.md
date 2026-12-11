<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/stamponomy-banner-dark.svg?v=2">
  <source media="(prefers-color-scheme: light)" srcset="assets/stamponomy-banner-light.svg?v=2">
  <img alt="Stamponomy — Open Taxonomy for LINE Stickers &amp; Emojis" src="assets/stamponomy-banner-light.svg?v=2" width="640" height="136">
</picture>

<p>
  LINE スタンプ・絵文字の表情・動作・感情・意図を日本語で構造化する、<br>
  <strong>CC0-1.0</strong> のオープン・メタデータプロジェクト。
</p>

<p>
  <a href="stats.json"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnemuio-o%2Fstamponomy%2Fmain%2Fstats.json&query=%24.records&label=Records&color=06C755&style=flat-square" alt="Total Records"></a>
  <a href="stats.json"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnemuio-o%2Fstamponomy%2Fmain%2Fstats.json&query=%24.packages&label=Packages&color=0EA5E9&style=flat-square" alt="Total Packages"></a>
  <a href="#現在の網羅率進捗"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnemuio-o%2Fstamponomy%2Fmain%2Fstats.json&query=%24.coverage.target_display&label=Coverage&color=10B981&style=flat-square" alt="Target Coverage"></a>
  <a href="LICENSE-DATA"><img src="https://img.shields.io/badge/Data-CC0--1.0-06C755?style=flat-square" alt="Data License: CC0-1.0"></a>
  <a href="LICENSE-CODE"><img src="https://img.shields.io/badge/Code-MIT-1E293B?style=flat-square" alt="Code License: MIT"></a>
  <a href="https://github.com/nemuio-o/stamponomy/actions/workflows/validate.yml"><img src="https://img.shields.io/github/actions/workflow/status/nemuio-o/stamponomy/validate.yml?branch=main&style=flat-square&label=validate" alt="Validate CI"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-06C755?style=flat-square" alt="PRs Welcome"></a>
</p>

<p>
  <a href="#クイックスタート">クイックスタート</a> &nbsp;·&nbsp;
  <a href="#ai--検索開発者向け">AI / 検索向け</a> &nbsp;·&nbsp;
  <a href="#対象範囲と方針">対象範囲</a> &nbsp;·&nbsp;
  <a href="#リポジトリ構成">構成</a> &nbsp;·&nbsp;
  <a href="#参加する">参加する</a>
</p>

</div>

> [!IMPORTANT]
> 本リポジトリにはスタンプ・絵文字の画像ファイルや LINE 公式のパッケージ名・説明文は含みません。独自に記述した日本語メタデータ（CC0-1.0）のみを公開しています。

## 現在の網羅率・進捗

<!-- COVERAGE:START -->
> 最終集計日: **2026-12-11**（`npm run build:sqlite` で自動更新）

| 指標 | 進捗バー | 現在値 / 基準 | 網羅率 |
| :--- | :--- | ---: | ---: |
| **主要マイルストーン（日本語 10,000 パッケージ目標）** | `████████████████████` | 18,312 / 10,000 pkg | **183.1%** |
| **LINE ストア全体推定（プレミアム対象 1,500 万種基準）** | `░░░░░░░░░░░░░░░░░░░░` | 18,312 / 15,000,000 pkg | **0.1221%** |
| パッケージ文脈（`context`） | `████████████████████` | 18,312 / 18,312 pkg | 100.0% |
| モチーフ属性（`motif`） | `██████████████████░░` | 564,685 / 645,488 件 | 87.5% |
| スタイル属性（`style`） | `█████████████░░░░░░░` | 432,562 / 645,488 件 | 67.0% |
| 文字抽出（`has_text` / `text_ja`） | `████████████░░░░░░░░` | 388,313 / 645,488 件 | 60.2% |
| 目視レビュー済み（`reviewed`） | `░░░░░░░░░░░░░░░░░░░░` | 0 / 645,488 件 | 0.0% |
| 英語翻訳（`en`） | `░░░░░░░░░░░░░░░░░░░░` | 0 / 645,488 件 | 0.0% |
<!-- COVERAGE:END -->

※ LINE ストア全体推定の分母（1,500 万パッケージ）は LINE ヤフー公式発表の「LINEスタンプ プレミアム」対象スタンプ数（1,500 万種類以上）を基準としています。

## クイックスタート

依存ゼロ（Node.js 24+）で正規化 JSONL（`dist/stamponomy.jsonl`）を生成できます。

```bash
git clone --depth 1 https://github.com/nemuio-o/stamponomy.git
cd stamponomy && node scripts/build.ts --include-draft
head -n 3 dist/stamponomy.jsonl
```

> [!TIP]
> データファイル数が多いため、履歴全体を取得しない `--depth 1` でのクローンを推奨します。ビルド済み成果物（`stamponomy.jsonl` / `manifest.json` / `SHA256SUMS`）は [GitHub Releases](https://github.com/nemuio-o/stamponomy/releases) からも直接取得できます。

## AI / 検索開発者向け

検索・対話AI・RAG・代替テキスト生成などから機械的に参照できるエンドポイントを提供しています。

- **LLM 向け案内**：[`llms.txt`](llms.txt)
- **JSON Schema**：[`schema/package.schema.json`](schema/package.schema.json)
- **統計 JSON（動的バッジ参照元）**：[`stats.json`](stats.json)
- **統制語彙**：[`docs/emotion-vocabulary.md`](docs/emotion-vocabulary.md)（`emotion` 12語 / `intent` 14語）
- **データ辞書**：[`docs/data-dictionary.md`](docs/data-dictionary.md)

<details>
<summary><strong>1アイテム分の JSON サンプルを見る</strong></summary>

```json
{
  "id": "52002734",
  "resource_type": "STATIC",
  "name": { "ja": "両手を上げて喜ぶ白うさぎ" },
  "description": { "ja": "満面の笑みで両手を高く掲げ、うれしそうに飛び跳ねている白いウサギ。" },
  "emotion": ["joy", "excitement"],
  "intent": ["celebrate"],
  "has_text": false,
  "motif": ["animal"],
  "style": ["cute"],
  "tags": ["うさぎ", "万歳", "やったー", "笑顔"],
  "provenance": {
    "captured_at": "2026-12-08",
    "description_source": "vision",
    "keyword_source": "line"
  },
  "review": { "status": "draft" }
}
```

</details>

## 対象範囲と方針

すべての LINE スタンプおよび LINE 絵文字の網羅を目標に、以下の領域を段階的に拡充しています（最新の収録件数は上部バッジおよび [`stats.json`](stats.json) に自動反映されます）。

- **LINE スタンプ**：表情・動作・感情・意図の日本語メタデータ拡充と、`draft` → `reviewed` の目視レビュー
- **LINE 絵文字**：絵文字パッケージの収録拡大
- **多言語・検索属性**：英語訳（`en`）および `has_text`・`text_ja`・`motif`・`style` の補完

## リポジトリ構成

| パス | 役割 | ライセンス |
| :--- | :--- | :--- |
| `data/stickers/` | スタンプのパッケージ別メタデータ JSON | CC0-1.0 |
| `data/emojis/` | 絵文字のパッケージ別メタデータ JSON | CC0-1.0 |
| `schema/` | バリデータが参照する `package.schema.json` | MIT |
| `scripts/` | 整形（`format.ts`）・検証（`validate.ts`）・ビルド（`build.ts`） | MIT |
| `docs/` | 統制語彙・データ辞書・設計ドキュメント | MIT |
| `assets/` | ライト／ダーク対応の SVG ロゴ・アイコンマーク | MIT |
| `stats.json` / `llms.txt` | 動的バッジ用統計 JSON と AI 向け案内 | CC0-1.0 / MIT |

## 参加する

新規パッケージの追加、`draft` データの目視レビュー、多言語化や属性補完の Pull Request を歓迎しています。

```bash
# PR 前のローカル検証（Node.js 24+・npm install 不要）
node scripts/format.ts
node scripts/validate.ts
node --test test/validate.test.ts
```

詳細なルールは [CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。

## データ配布（GitHub はコード管理・データ本体は Hugging Face Datasets）

本プロジェクトは、**コード・スキーマ・検証・MCP サーバーを GitHub** で管理し、**大規模データ本体（Parquet / 圧縮 SQLite）を Hugging Face Datasets** で配信するハイブリッド構成を採用しています。

```bash
# 1. ローカルで Hugging Face 用 Parquet（zstd 圧縮）＋ Dataset Card を生成
npm run export:hf

# 2. Hugging Face へ公開（事前に hf auth login または環境変数 HF_TOKEN を設定）
npm run publish:hf
```

GitHub Actions（.github/workflows/hf-sync.yml）にリポジトリシークレット HF_TOKEN を設定すれば、タグプッシュや手動実行で Hugging Face Datasets へ自動同期されます。

## MCP サーバー（AI エージェント直接連携）

依存パッケージゼロ（Node.js 24+ 標準 
ode:sqlite + FTS5）で、LLM や AI エージェントからスタンプ・絵文字の意味解釈や文脈推薦を直接呼び出せます。

```bash
# SQLite FTS5 インデックスを生成（dist/stamponomy.sqlite）
npm run build:sqlite

# MCP サーバー起動（stdio JSON-RPC 2.0）
npm run mcp
```

公開ツール：lookup_asset（ID 1件の意味取得）、get_package（パッケージ全件取得）、search_assets（日本語全文・感情・意図・モチーフ・スタイル検索）、ecommend_assets（会話文脈からのスタンプ推薦）、dataset_stats（収録統計）。

## 運用・拡張 CLI

```bash
node scripts/validate.ts --cross-file --warn-duplicates # クロスファイルID重複検査＋定型文警告
node scripts/review.ts --summary                        # draft / reviewed 進捗確認
node scripts/review.ts --approve <pkgId> --by @handle   # レビュー済みへ昇格
node scripts/ingest-diff.ts --query 猫 --limit 10       # 未収録パッケージの差分候補抽出
node scripts/i18n-status.ts --report                    # 英語（en）翻訳カバレッジ確認
```

## ライセンス

- **データ**（`data/`, `examples/`, `stats.json`）：[CC0-1.0](LICENSE-DATA)
- **コード・スキーマ・ドキュメント**（`scripts/`, `schema/`, `test/`, `docs/`, `assets/`）：[MIT License](LICENSE-CODE)
- 権利者の方からの削除要請等は Issue にてご連絡ください。
