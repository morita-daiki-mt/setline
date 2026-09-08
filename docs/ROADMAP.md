# Setline 実装ロードマップ

## 方針

各マイルストーンは、次工程が前工程の未確定事項に依存しない順序で進める。見た目だけの画面を先行させず、最初から実データ境界とオフライン復元を通す。

## M0: リポジトリと設計

- README、プロダクト仕様、技術設計、UI設計を確定
- Private GitHubリポジトリを作成
- PDF、XLSX、Privateデータ、秘密情報の除外を確認
- GitHub、Cloudflare、Sentry、OAuth Appの準備手順を記載

完了条件:

- 設計文書間に矛盾がない
- Git追跡対象に購入資料と個人データが存在しない
- Private remoteへ初回pushできる

## M1: プロジェクト基盤

- TanStack Start + React 19 + pnpm
- Cloudflare Vite plugin / Wrangler
- HeroUI v3 + Tailwind CSS v4
- Tabler Icons
- Biome、TypeScript、Vitest、Playwright
- 環境変数schema
- GitHub ActionsのCI
- ダークデザイントークンと基本shell

完了条件:

- ローカルでWorker互換の開発サーバーが起動する
- build、typecheck、lint、unit testがCIで通る
- モバイル/PCのナビゲーションshellが表示される

## M2: D1と認証

- Drizzle schemaとmigration
- Better AuthのD1接続
- GitHub OAuth
- numeric GitHub user ID allowlist
- owner認可middleware
- セキュリティヘッダー
- Cloudflare Free環境への初回deploy
- SentryのPII除去設定

完了条件:

- 許可ユーザーだけがログインできる
- 別ユーザーIDのデータへアクセスできないことをintegration testで確認
- Secretsがクライアントbundleとログへ含まれない

## M3: 種目・プログラム・サイクル

- 種目マスター
- 重量形式と刻み
- プログラム/Day/slot/ruleモデル
- サイクル作成、前回選択継承、差し替え
- 設定snapshot
- Week 1目標の確認

完了条件:

- 初回セットアップと次サイクル継承の両方が動く
- 後から設定を変えても過去snapshotが変わらない
- 購入教材固有データがsource treeへ存在しない

## M4: セッションのオンライン版

- 次Day提案
- session開始
- 任意種目順
- ウォームアップ
- 重量/左右REP/RPE入力
- RPE完了とREST timer
- 理由付きスキップ
- 一時中断、部分完了、取消、復元
- Day/Week進行

完了条件:

- 推薦どおりならRPEの1タップでセットが完了する
- すべての状態遷移をE2Eで確認できる
- 取消済みセッションが進行へ影響しない

## M5: 推薦エンジン

- 比較対象抽出
- 前回最良セット
- 上限REP増量
- セット番号別REP
- 2セッション連続未達の減量
- 左右種目
- ウォームアップ生成
- 次サイクル初期提案
- reason code表示

完了条件:

- 仕様の表形式ケースがすべてunit testを通る
- 同じ入力で同じ推薦が再現される
- 推薦値をユーザーが開始前に修正できる

## M6: オフラインPWA

- manifestとホーム画面対応
- app shell precache
- Dexie schema
- active session snapshot
- outboxと冪等sync
- revision競合
- 未同期表示
- leaseと端末引継ぎ
- Service Worker更新制御
- deadline timer復元

完了条件:

- オフラインでセッションを最初から最後まで記録できる
- アプリ強制終了後も進行中sessionを復元できる
- 再送でセットが重複しない
- 別端末へ同期済み地点から引き継げる
- iPhone Chromeのホーム画面PWAで実機確認できる

## M7: 履歴と分析

M7〜M9のタスク別の実装手順、データ契約、受入テストは[詳細設計](M7_M9_IMPLEMENTATION_DESIGN.md)を参照する。

- 履歴一覧と詳細
- 完了後編集
- 種目別グラフ
- e1RM、REP PR、同RPE比較
- サイクルoverlay
- 体重推移
- モバイル/PCレスポンシブ

完了条件:

- 修正後に未開始推薦だけが更新される
- 主要グラフがモバイルとPCで読める
- グラフ値をテキストでも確認できる

## M8: XLSX移行と本番移行

- 架空fixtureによるparser
- dry-run report
- 全項目変換
- 欠損/警告
- `legacy_assumed_equal`
- source hashによる冪等性
- 最新XLSXの本番import
- 移行後照合

完了条件:

- sheet別・Week別の件数が元ファイルと一致する
- 無効値と欠損値がレポートされる
- 二重実行でデータが増えない
- 個人XLSXと変換物がGit/Sentryへ残らない

## M9: ハードニングと運用開始

- Cloudflare/Sentry/GitHub予算と通知
- Actions権限最小化とSHA pin
- CSP/CSRF/rate limit
- 全owner認可の監査
- PWA更新/rollback手順
- D1 backup/restore手順
- アクセシビリティ監査
- 実機ジムテスト

完了条件:

- 主要脅威モデルと対策が文書化されている
- 無料枠を超えて自動課金されない
- 本番障害時の復旧手順を実行できる
- 次サイクルをSetlineで開始できる

## MVP後の候補

- JSON/CSV export
- 曜日スケジュールと通知
- ライトテーマ
- 周囲径
- より柔軟なプログラムビルダー
- 複数ユーザー
- 独自ドメイン
- Terraformによる複数環境管理

これらはMVPのデータモデルを壊さず追加できるようにするが、先行実装しない。
