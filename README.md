# Setline

Setlineは、筋力トレーニングの目標提示、セット記録、休憩管理、振り返りを最小限の操作で行うための、オフライン対応Webアプリケーションです。

ジムではiPhoneから片手で素早く記録し、自宅ではPCから種目ごとの進捗やサイクル間の変化を確認することを目的としています。

## Status

M2のD1と認証はlocal実装、remote migration、Cloudflare deploy、GitHub OAuthの本番login確認まで完了しています。MVPの仕様、アーキテクチャ、UI方針、実装順を以下の文書で管理しています。

- [プロダクト仕様](docs/PRODUCT.md)
- [技術設計](docs/TECHNICAL.md)
- [UI設計](docs/UI.md)
- [ロードマップ](docs/ROADMAP.md)
- [実装ガイド](docs/GUIDES/README.md)
- [作業TODO](docs/TODO/README.md)

## Product principles

- ジム中の入力を極力減らす
- 推薦値どおりならRPEの1タップだけでセットを記録する
- 通信が不安定でも進行中セッションを失わない
- 推薦の根拠をユーザーが理解・修正できる
- モバイル入力とPC分析を同じデータで扱う
- プログラム定義と個人データをアプリケーションコードから分離する
- 特定の教材やトレーニング方式をコードへハードコードしない

## Planned stack

- TypeScript / React 19
- TanStack Start / TanStack Router / Server Functions
- HeroUI v3 / Tailwind CSS v4
- `@tabler/icons-react`
- Cloudflare Workers / D1
- Drizzle ORM / Zod
- Better Auth / GitHub OAuth
- Dexie / IndexedDB / Service Worker
- Recharts
- pnpm / Biome / Vitest / Playwright
- GitHub Actions / Cloudflare CLI (`cf`)
- Sentry

TanStack StartのServer Functionsをアプリケーション境界として利用します。MVPではHono、oRPC、モノレポ、専用APIサーバーを追加しません。

初回のデータベース設定は[ローカル設定と公開用サンプル](docs/GUIDES/M9_PUBLIC_FILES.md)を参照してください。

## Deployment policy

- 公開リポジトリで開発し、個人用の資料や環境固有の設定は Git の管理対象から外す
- 環境はローカルと本番の2つだけにする
- `main` への push 後に GitHub Actions で CI を実行し、通過後に手動で Cloudflare Workers へデプロイする
- WorkersとD1はFreeプランから開始する
- Worker設定は`cloudflare.config.ts`、DBスキーマはDrizzle migrationを正本とする
- Terraformは複数環境、独自DNS、R2、Queuesなどが必要になった時点で導入を再検討する
- Dockerは任意の開発環境として扱い、本番ランタイムには使用しない

## Privacy and intellectual property

このリポジトリには、購入した資料、スプレッドシート、個人のトレーニング履歴、Private seed、D1 dump、OAuth情報、環境変数を保存しません。

プログラム固有の内容と個人データは、Git管理外のローカルファイルまたはPrivate D1データとして扱います。アプリケーションコードには、可変週数・可変Day数・可変ルールを扱う汎用的な仕組みだけを実装します。

## Cost policy

MVPの月額運用費は0円を目標とします。

- Cloudflare Workers/D1: Freeプラン
- GitHub Actions: 標準の Linux ランナー
- Sentry: Developerプラン
- Better Auth: セルフホスト
- `workers.dev`: 無料URL
- 独自ドメイン: 必要になった時だけ購入

従量課金を自動的に有効化せず、無料枠超過時は処理またはCIを停止させます。

## License

ライセンスは付与していません。All rights reserved.
