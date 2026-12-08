# Stamponomy

**Stamponomy**（Stamp × Taxonomy）は、すべての LINE スタンプ・絵文字の表情・動作・感情・意図を日本語で言語化し、機械可読な**説明メタデータ**として体系化・公開するオープンデータプロジェクトです。

画像・公式名称・公式説明文などの権利物は一切含めず、誰でもフォークして 1 パッケージ単位で追加・レビューできる構成（fork-friendly）を採用しています。

## プロジェクトの目的

- 日本語圏の LINE スタンプ・絵文字を網羅的にインデックス化し、感情（`emotion`）・意図（`intent`）・情景説明（`description`）・タグ（`tags`）を CC0 オープンデータとして整備すること
- 検索・推薦・アクセシビリティ（代替テキスト）・対話システム・言語研究など、誰でも自由に使える標準スキーマと配布物（JSONL）を提供すること

## 公開するもの / 公開しないもの

公開するもの:

- 独自に作成した説明メタデータ（`description`、`emotion`、`intent`、`tags`、`name`）
- 識別情報（`package_id`、item の `id`、`resource_type`）
- 由来情報（`provenance`）およびレビュー状態（`review`）

公開しないもの:

- スタンプ・絵文字の画像ファイル
- LINE の公式パッケージ名・公式説明文そのもの
- 個人情報（チャットログ、スクリーンショット等）

## ライセンス

- コード（`scripts/`, `.github/` など）: **MIT** — [`LICENSE-CODE`](LICENSE-CODE)
- データ（`data/`, `examples/`）: **CC0-1.0** — [`LICENSE-DATA`](LICENSE-DATA)

データはパブリックドメイン（CC0-1.0）として提供します。クレジット表記は不要ですが、`contributors` に協力者を記録できます。

## 配布物（Releases）

集約済みファイルはリポジトリにコミットせず、タグ（`data-YYYY.MM.DD`）の push 時に CI が自動生成して Releases へ添付します。

- `line-assets.jsonl` … 1行1アセットの決定的な JSONL（デフォルトは `reviewed` のみ）
- `manifest.json` … パッケージ数・件数・出所サマリー
- `SHA256SUMS` … 検証用チェックサム

安定ダウンロード URL: `https://github.com/nemuio-o/stamponomy/releases/latest/download/line-assets.jsonl`

`main` ブランチはワークキュー（ドラフトを含む作業場）です。利用時は Releases の成果物を使うか、`node scripts/build.mjs` でビルドしてください。形式の詳細は [`docs/data-dictionary.md`](docs/data-dictionary.md) を参照してください。

## データ形式

1 パッケージ = 1 ファイル（`items` は `id` 昇順）:

```text
data/stickers/<packageId>.json
data/emojis/<packageId>.json
```

例（[`examples/stickers/9000001.json`](examples/stickers/9000001.json) の抜粋）:

```json
{
  "schema_version": 1,
  "type": "sticker",
  "package_id": "9000001",
  "license": "CC0-1.0",
  "status": "active",
  "items": [
    {
      "id": "1",
      "resource_type": "STATIC",
      "name": { "ja": "あいさつ", "en": "Greeting" },
      "emotion": ["joy"],
      "intent": ["greeting"],
      "tags": ["あいさつ", "手を振る"],
      "description": { "ja": "手を振って明るくあいさつしている" },
      "provenance": {
        "keyword_source": "line",
        "keywords_raw": ["hi", "howdy"],
        "captured_at": "2026-10-12",
        "description_source": "human"
      },
      "review": { "status": "reviewed", "reviewed_by": "@nemuio-o", "reviewed_at": "2026-10-12" }
    }
  ]
}
```

- JSON Schema（正）: [`schema/package.schema.json`](schema/package.schema.json)
- データモデル設計: [`docs/data-model.md`](docs/data-model.md)
- 統制語彙（emotion / intent）: [`docs/emotion-vocabulary.md`](docs/emotion-vocabulary.md)

## 説明文の方針（重要）

- 公式の商品名・説明文・keywords を**そのまま説明として流用しない**。
- `description` は各画像から読み取れる表情・動作・使われる状況を**自然な日本語文**で記述する（英語任意）。
- 自動生成（`vision` / `llm`）された記録は `review.status: "draft"` として管理し、人手による画像照合と公開権限の確認を経て `reviewed` に昇格する。
- `validate.mjs` はスキーマ整合性・canonical 形式・ID 昇順・キーワード羅列の有無を自動検査します。

## 使い方（依存ゼロ・Node.js 24+）

```bash
node scripts/validate.mjs        # data/ と examples/ を全件検証
node scripts/validate.mjs <file> # 指定ファイルのみ検証（増分用）
node scripts/format.mjs          # canonical 形式に正規化（--check で検査のみ）
node scripts/build.mjs           # dist/ に配布物を生成（--include-draft でドラフト含む）
node --test "test/**/*.test.mjs" # 検証器のテスト
```

`npm install` は不要です。

## コントリビュート

手順は [`CONTRIBUTING.md`](CONTRIBUTING.md)、行動規範は [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) を参照してください。

1. `data/` に 1 パッケージ分の JSON ファイルを追加
2. `node scripts/format.mjs`
3. `node scripts/validate.mjs`
4. Pull Request を作成（CC0 提供の表明を確認）

## ロードマップ

- [x] データモデル・検証・整形・配布パイプラインの整備
- [x] 画像ベースの並列ドラフト収集フロー（50,000 件単位のマイルストーン運用）
- [ ] LINE 絵文字（24桁16進 `productId`）向けスキーマ拡張と収集開始
- [ ] 人手レビュー・公開権限確認による `reviewed` 昇格と Releases 公開
- [ ] 検索 API / Web カタログの構築

## サンプルについて

`examples/` の `package_id` は実在の LINE アセットを指さない**合成 ID**です。CI でスキーマ検証されますが、データセットおよびリリース成果物には含まれません。

## 権利・削除の要請

本リポジトリは画像・公式名称を掲載していません。掲載内容に問題がある場合は Issue よりご連絡ください。権利者からの要請に応じて速やかに修正・削除します。
