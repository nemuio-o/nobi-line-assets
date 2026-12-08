<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/stamponomy-banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/stamponomy-banner-light.svg">
  <img alt="Stamponomy — Open Taxonomy for Every LINE Sticker &amp; Emoji" src="assets/stamponomy-banner-light.svg" width="680">
</picture>

### 「地球上のすべての LINE スタンプと絵文字に、ことばの標本ラベルを貼る。」

**Stamponomy**（Stamp × Taxonomy）は、世界中の LINE スタンプ・絵文字の表情・動作・感情・意図を日本語で言語化し、<br>
機械可読な **CC0 オープンデータ** として全網羅を目指すプロジェクトです。

<p>
  <a href="LICENSE-DATA"><img src="https://img.shields.io/badge/Data-CC0--1.0-06C755?style=flat-square" alt="Data License: CC0-1.0"></a>
  <a href="LICENSE-CODE"><img src="https://img.shields.io/badge/Code-MIT-1E293B?style=flat-square" alt="Code License: MIT"></a>
  <a href="https://github.com/nemuio-o/stamponomy/actions/workflows/validate.yml"><img src="https://img.shields.io/github/actions/workflow/status/nemuio-o/stamponomy/validate.yml?branch=main&style=flat-square&label=validate" alt="Validate CI"></a>
  <img src="https://img.shields.io/badge/Draft%20Records-38%2C000%2B-F59E0B?style=flat-square" alt="Draft Records: 38,000+">
  <img src="https://img.shields.io/badge/Target-All%20Stickers%20%26%20Emojis-0EA5E9?style=flat-square" alt="Target: All Stickers & Emojis">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-06C755?style=flat-square" alt="PRs Welcome"></a>
</p>

<p>
  <a href="#-stamponomy-とは">コンセプト</a> &nbsp;·&nbsp;
  <a href="#-全網羅マイルストーン">全網羅ロードマップ</a> &nbsp;·&nbsp;
  <a href="#-あなたもスタンプ分類学者になりませんか">参加する</a> &nbsp;·&nbsp;
  <a href="#-標本ラベルデータ形式">データ形式</a> &nbsp;·&nbsp;
  <a href="#-使い方依存ゼロnodejs-24">使い方</a>
</p>

</div>

---

## 🔬 Stamponomy とは？

チャットで毎日飛び交うスタンプや絵文字は、実は「日本語の感情表現の巨大なデータベース」です。  
けれど、画像そのものには著作権があり、検索・アクセシビリティ（代替テキスト）・対話システム・感情研究などで自由に使える**オープンな言語メタデータ**はほとんど存在しません。

**Stamponomy** は、生物に学名と標本ラベルをつける分類学（Taxonomy）のように、**画像や公式名称を一切載せず**、1枚ずつの表情・動き・ニュアンスだけを自然な日本語と統制語彙で記録する「スタンプの標本帳」です。

| ✅ 公開するもの（CC0-1.0） | 🚫 公開しないもの |
| :--- | :--- |
| 独自に記述した日本語説明・名前・タグ（`description` / `name` / `tags`） | スタンプ・絵文字の画像ファイル |
| 統制語彙による感情・意図ラベル（`emotion` / `intent`） | LINE の公式パッケージ名・公式説明文そのもの |
| 識別情報（`package_id` / item `id` / `resource_type`） | 個人情報（トーク履歴・スクリーンショット等） |
| 由来メタデータ（`provenance`）とレビュー状態（`review`） | 未許諾の転載テキストや外部メタデータのコピー |

---

## 🗺️ 全網羅マイルストーン

最終目標は **日本語圏の LINE スタンプ・LINE 絵文字の全量網羅** です。  
現在は 50,000 件ごとのマイルストーンでドラフト収集・検証を進めつつ、絵文字（24桁16進 `productId`）へのスキーマ拡張と人手レビュー体制を整えています。

| マイルストーン | 対象 | 状態 | 進捗メモ |
| :--- | :--- | :--- | :--- |
| **Phase 1: 基盤整備** | スキーマ・検証器・CI・Releases 配布 | ✅ 完了 | 依存ゼロの Node.js 検証・ビルド基盤 |
| **Phase 2: 38,000 件突破** | LINE スタンプ（950 パッケージ） | ✅ `main` 反映済 | 初回ドラフト基盤をマージ済み（PR #1） |
| **Phase 3: 50,000 件到達** | LINE スタンプ（1,250 パッケージ） | 🚧 進行中 | 並列収集・視覚確認パイプライン稼働中 |
| **Phase 4: 100,000 件＋絵文字解禁** | スタンプ＋LINE 絵文字（`data/emojis/`） | 🔜 予定 | 24桁16進 `productId` 対応スキーマ拡張 |
| **Phase 5: 全網羅 & `reviewed` 公開** | 全 LINE スタンプ・絵文字 | 🌱 募集中 | 人手レビュー・CC0確認を経て Releases 配信 |

```mermaid
flowchart LR
  A["LINE STORE<br/>公開ページ"] --> B["視覚確認 &amp; 言語化<br/>(draft JSON)"]
  B --> C["自動検証<br/>format / validate / test"]
  C --> D["人手レビュー &amp;<br/>権利確認 (reviewed)"]
  D --> E["Releases 配布<br/>line-assets.jsonl (CC0)"]
```

---

## 🤝 あなたも「スタンプ分類学者」になりませんか？

「全部網羅する」なんて、ひとりの力だけでは果てしない挑戦です。  
だからこそ、Stamponomy は **1 パッケージ＝1 ファイル** でコンフリクトしにくい **fork-friendly** 設計にしています。**好きなスタンプを 1 パッケージ分だけ言葉にしてみる**——それだけでも立派な貢献です！

### 参加のしかた（どれか1つからでOK）

1. **✍️ 新しい標本を追加する** — まだ `data/` にないスタンプを 1 パッケージ分追加して PR（1件からでも歓迎）
2. **👀 ドラフトをレビューする** — `review.status: "draft"` の記録を実画像と照合し、より自然な日本語へブラッシュアップして `reviewed` に昇格
3. **🛠️ ツール・スキーマを育てる** — 絵文字（24桁16進 ID）対応、検索 UI・ビューア、重複検知やレビュー支援ツールの改善

> [!TIP]
> **最短4ステップで初PR！**
> 1. このリポジトリを Fork して `data/stickers/<packageId>.json` を追加（または既存ドラフトを修正）
> 2. `node scripts/format.mjs` で正規化
> 3. `node scripts/validate.mjs` でエラー 0 件を確認
> 4. Pull Request を作成（CC0 提供に同意） — 詳細は [`CONTRIBUTING.md`](CONTRIBUTING.md) へ！

---

## 🏷️ 標本ラベル（データ形式）

1 パッケージにつき 1 つの JSON ファイルを配置し、`items` は `id` 昇順で保持します。

```text
data/stickers/<packageId>.json   # LINE スタンプ 1 パッケージ
data/emojis/<packageId>.json     # LINE 絵文字 1 パッケージ
```

<details>
<summary><b>📄 標本 JSON のサンプルを見る（<code>examples/stickers/9000001.json</code> より抜粋）</b></summary>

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
      "review": {
        "status": "reviewed",
        "reviewed_by": "@nemuio-o",
        "reviewed_at": "2026-10-12"
      }
    }
  ]
}
```

</details>

- **JSON Schema（正）**: [`schema/package.schema.json`](schema/package.schema.json)
- **データモデル設計**: [`docs/data-model.md`](docs/data-model.md)
- **統制語彙（emotion / intent）**: [`docs/emotion-vocabulary.md`](docs/emotion-vocabulary.md)
- **データ辞書・配布仕様**: [`docs/data-dictionary.md`](docs/data-dictionary.md)

### 説明文のルール（大切）

- 公式の商品名・説明文・keywords を**そのまま説明文にコピーしません**。
- `description.ja` は画像から読み取れる表情・動作・使われる場面を**自然な日本語文**で書きます（`validate.mjs` がキーワード羅列を自動検知します）。
- AI や視覚解析によるドラフトは `review.status: "draft"` とし、人手による確認・権利チェック後に `reviewed` となります。

---

## ⚡ 使い方（依存ゼロ・Node.js 24+）

`npm install` は不要です。Node.js さえあればすぐ検証・ビルドできます。

```bash
node scripts/validate.mjs                 # data/ と examples/ を全件検証
node scripts/validate.mjs <file>          # 指定ファイルのみ増分検証
node scripts/format.mjs                   # canonical 形式に正規化（--check で検査のみ）
node scripts/build.mjs                    # dist/ に配布物を生成（reviewed のみ）
node scripts/build.mjs --include-draft    # ドラフトを含めてビルド
node --test "test/**/*.test.mjs"          # 検証器のユニットテスト
```

### 配布物（GitHub Releases）

集約済みの成果物はリポジトリへ直接コミットせず、タグ（`data-YYYY.MM.DD`）時に CI が生成して Releases へ添付します。

- `line-assets.jsonl` — 1行1アセットの決定的な JSONL
- `manifest.json` — パッケージ数・件数・出所サマリー
- `SHA256SUMS` — 改ざん検証用チェックサム

安定 URL: `https://github.com/nemuio-o/stamponomy/releases/latest/download/line-assets.jsonl`

> [!NOTE]
> `main` ブランチはドラフトを含む**ワークキュー**です。アプリや研究でそのまま使う場合は Releases の配布物を利用するか、`node scripts/build.mjs` で必要な条件のファイルを作成してください。`examples/` 配下の ID は検証用の合成 ID であり、配布物には含まれません。

---

## 📜 ライセンス & 権利・削除の要請

- **コード**（`scripts/`, `.github/` 等）: [MIT License](LICENSE-CODE)
- **データ**（`data/`, `examples/`）: [CC0-1.0 Universal](LICENSE-DATA)（パブリックドメイン）
- **行動規範**: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

本リポジトリは画像ファイルおよび公式名称を掲載していません。掲載内容に問題がある場合や権利者様からの修正・削除のご要請は、リポジトリの [Issues](https://github.com/nemuio-o/stamponomy/issues) よりご連絡ください。速やかに対応いたします。

<div align="center">
  <br>
  <sub>Made with curiosity by Stamponomy contributors — 1スタンプから、すべての感情を言葉に。</sub>
</div>
