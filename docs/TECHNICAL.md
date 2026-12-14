# Setline 技術設計

M7〜M9の具体的な入出力、保存契約、処理順、検証条件は[M7からM9の実装設計](M7_M9_IMPLEMENTATION_DESIGN.md)で補足する。

## 1. 設計方針

- 単一リポジトリ、単一TanStack Startアプリ、単一Cloudflare Workerとする
- UI、サーバー境界、DB型をTypeScriptで一貫させる
- 外部向けREST APIは作らず、画面からの操作には型付きServer Functionsを使用する
- オフライン操作を第一級のユースケースとして扱う
- サーバーD1を正本、IndexedDBを端末キャッシュと未同期操作の保管場所とする
- プログラム固有データと個人データをGit管理外に置く
- 無料枠を優先し、従量課金を自動で有効化しない

## 2. 技術スタック

| 領域 | 技術 | 役割 |
| --- | --- | --- |
| 言語 | TypeScript | クライアント、サーバー、CLI共通 |
| フレームワーク | TanStack Start | SSR、Router、Server Functions |
| UI | React 19 | 画面と状態管理 |
| UI部品 | HeroUI v3 | アクセシブルなコンポーネント |
| CSS | Tailwind CSS v4 | トークンとレイアウト |
| アイコン | `@tabler/icons-react` | 操作、ナビゲーション、状態表示 |
| グラフ | Recharts | 進捗と比較グラフ |
| 検証 | Zod | 入力、環境変数、import検証 |
| ORM | Drizzle ORM | D1クエリとmigration |
| DB | Cloudflare D1 | サーバー正本 |
| 認証 | Better Auth | GitHub OAuth、セッション |
| 端末DB | Dexie 4 | IndexedDB、outbox、端末snapshot |
| PWA | vite-plugin-pwa | manifest、Service Worker |
| 監視 | Sentry | 匿名化した例外情報 |
| 品質 | Biome / Vitest / Playwright | 静的検査、単体、E2E |
| 配備 | GitHub Actions / Wrangler | CI/CD |

TanStack StartはRC段階のため、lockfileでバージョンを固定する。React Server Componentsなどの実験機能はMVPで使用しない。

## 3. 構成

### インフラ構成

```mermaid
flowchart LR
    User([利用者]) --> Browser["ブラウザ / PWA"]
    subgraph CF["Cloudflare"]
        Worker["Cloudflare Worker<br/>setline"]
        Assets["Static Assets<br/>JS / CSS / オフライン画面"]
        DB[("D1<br/>setline")]
        Worker -->|ASSETS| Assets
        Worker -->|DB| DB
    end
    Browser -->|HTTPS| Worker
    Browser -->|ログイン| GitHub["GitHub OAuth"]
    Worker <-->|Better Auth| GitHub
    Worker -.->|DSN 設定時のみ| Sentry["Sentry"]
```

[Worker](../src/server.ts) は GET と HEAD で静的資産を先に検索し、見つからなければ TanStack Start に処理を渡す。
[GitHub Actions](../.github/workflows/ci.yml) は検証までを実行し、Worker の配備と D1 の更新は[別のコマンド](../package.json)で行う。

### システム構成

```mermaid
flowchart TB
    subgraph Client["ブラウザ / PWA"]
        SW["Service Worker"] -->|起動用ファイル| Cache[("Cache Storage")]
        SW -->|通信失敗時の画面| UI["React / TanStack Router"]
        UI -->|セット記録| Sync["端末の同期処理"]
        Sync <-->|Dexie| Local[("IndexedDB<br/>進行状態 / 送信待ち / 競合")]
    end
    subgraph Server["Cloudflare Worker"]
        Start["TanStack Start"] --> Auth["Better Auth"]
        Start --> Fn["Server Functions<br/>認可 / 入力検証"]
        Fn --> Domain["ドメインロジック<br/>推薦 / 進行判定 / 集計"]
    end
    UI -->|履歴編集 / 進捗取得| Start
    Sync -->|未送信操作を順次送信| Start
    Auth -->|セッション| DB[("Cloudflare D1")]
    Fn -->|ワークアウト / 同期結果| DB
```

[同期処理](../src/offline/sync.ts)は、オンライン時もセット記録を先に端末へ保存する。
通信に失敗すると操作を送信待ちに残し、通信復帰時や画面の再表示時に再試行する。
[サーバー](../src/server/offline-functions.ts)が競合を返した場合は、操作を端末の競合一覧に移してその回の送信を止める。

Hono、oRPC、別APIサーバー、TurborepoはMVPでは採用しない。公開APIや別クライアントが必要になった時点で再評価する。

## 4. モジュール境界

```text
src/
├─ routes/           # TanStack Routerの画面とauth route
├─ features/         # workout, cycle, history, dashboard, settings
├─ server/           # Server Functions、middleware、DB access
├─ domain/           # エンティティ、推薦、進行、タイマー規則
├─ db/               # Drizzle schema、migration、repository
├─ offline/          # Dexie、outbox、同期、競合
├─ components/       # HeroUIを利用する共通UI
└─ styles/           # tokens、Tailwind、HeroUI overrides
```

ドメインロジックはCloudflare、React、D1へ直接依存させず、純粋関数としてテスト可能にする。

## 5. 中核データモデル

全IDはクライアントでも生成可能なUUIDとし、時刻はUTC ISO 8601、画面表示はAsia/Tokyoへ変換する。重量は小数誤差を避けるため最小単位へ正規化した整数または固定精度decimalとして保存する。

### 認証

- `user`
- `session`
- `account`
- `verification`

Better Authの正式schemaをmigrationとして管理する。

### 種目とプログラム

- `exercise`: owner、名称、重量形式、表示単位、最小増分、メモ、外部URL
- `program`: owner、名称、週数、Day数、状態
- `program_day`: program、順序、表示名
- `exercise_slot`: day、順序、セット数、REP範囲、RPE、休憩、規則ID
- `slot_option`: slotで選択可能なexercise
- `intensity_rule`: 対象期間、入力形式、進行からの除外条件

### サイクル

- `cycle`: owner、program、開始日、現在Week、状態
- `cycle_slot_selection`: cycle、slot、exercise、設定snapshot
- `cycle_target`: Week、slot、初期目標、承認状態

### セッション

- `workout_session`: cycle、Week、Day、状態、開始/終了時刻、編集device、revision
- `session_readiness`: 体重、睡眠、疲労
- `session_exercise`: 順序、exercise/slot snapshot、状態、推薦snapshot
- `set_log`: 種別、順序、推薦値、実績値、左右REP、RPE、完了時刻、skip理由
- `technique_log`: 規則snapshot、実施状態、追加REP
- `session_review`: クイックレビュー、メモ
- `tombstone`: 取消時刻、取消理由、復元時刻

### 同期

- `device`: owner、端末表示名、最終同期時刻
- `session_lease`: session、編集device、revision、更新時刻
- `sync_mutation`: clientMutationId、device、対象、操作、処理結果
- `sync_conflict`: mutation、server snapshot、client payload、解決状態
- `import_run`: source hash、状態、件数、警告

履歴の処方値と推薦理由はJSON snapshotとして保持するが、検索や集計に必要な重量、REP、RPE、日付は正規化列に保存する。

## 6. 型と値

```ts
type Rpe = 6 | 7 | 8 | 9 | 9.5 | 10

type WeightMode =
  | 'external'
  | 'barbell-total'
  | 'unilateral'
  | 'bodyweight'
  | 'bodyweight-added'
  | 'assistance'

type SetKind = 'warmup' | 'work' | 'technique'

type SkipReason =
  | 'time'
  | 'pain'
  | 'equipment'
  | 'other'

type SessionStatus =
  | 'in-progress'
  | 'paused'
  | 'completed'
  | 'partially-completed'
  | 'cancelled'
```

UI表示はkgに固定するが、DBにはunitを持たせ、将来のlb変換で履歴を壊さない。

## 7. Server Functions

公開REST APIは作らず、次のユースケース単位でServer Functionsを定義する。

- `getBootstrap`: ユーザー、設定、現在サイクル、未完了セッション
- `getDashboard`: 集計済み進捗、PR、体重推移
- `getHistory`: cursor paginationされたセッション履歴
- `createCycleDraft`: 継承された種目と次サイクル提案を作る
- `confirmCycle`: ユーザー修正後のサイクルを確定する
- `startWorkout`: Dayを検証してsession snapshotとleaseを作る
- `syncMutations`: 端末outboxを冪等に適用する
- `transferSessionLease`: 同期済みrevisionから編集端末を移す
- `completeWorkout`: 全セット状態を検証して進行を更新する
- `cancelWorkout` / `restoreWorkout`: 論理取消と復元
- `updateHistory`: 完了済み実績を修正して未開始推薦を無効化する
- `manageExercise`: 種目設定、メモ、外部URLを管理する

全Server Functionで以下を共通化する。

1. Better Auth sessionを検証する
2. allowlistを検証する
3. Zodで入力を検証する
4. 対象行のownerをsession user IDと比較する
5. revisionまたはidempotency keyを検証する
6. 最小限の情報だけを返す

クライアントから渡されたuser IDを認可判断に使わない。

## 8. 推薦エンジン

`domain/recommendation`に純粋関数として実装する。

入力:

- program/cycle/slot snapshot
- exerciseの重量形式と刻み
- 比較可能な過去set
- 対象Weekとセット番号

出力:

- 推薦重量
- 左右を含む推薦REP
- 目標RPE
- ウォームアップセット
- 休憩秒数
- 理由コードと表示用パラメータ
- 使用した過去set ID

理由は自由文だけで保存せず、`increase-after-top-reps`などのreason codeと数値パラメータを保存し、表示時に翻訳する。

## 9. オフライン設計

### IndexedDB

- `bootstrap`: 最後に同期したプログラムと現在サイクル
- `activeSession`: 編集中sessionの完全snapshot
- `outbox`: 未送信mutation
- `conflicts`: 解決待ち競合
- `meta`: schema version、device ID、最終同期時刻

### mutation envelope

```ts
interface SyncMutation {
  clientMutationId: string
  deviceId: string
  entityType: string
  entityId: string
  operation: string
  baseRevision: number
  occurredAt: string
  payload: unknown
}
```

- UI操作ではIndexedDB更新とoutbox追加を同一transactionで行う
- サーバーは `clientMutationId` にunique制約を持ち、再送を成功済みとして返す
- mutationは順序どおり送る
- `baseRevision`は旧クライアント互換のため受け付けるが、古いrevisionを理由に更新を拒否しない
- セットと履歴の更新はD1 batchで原子的に保存し、後から保存された値を採用する
- 同期成功後にだけoutboxから削除する
- Service WorkerのBackground Syncだけに依存せず、操作後、online、visibility復帰でflushする

### 複数端末からの保存

編集端末のleaseによる制限と引き継ぎUIを設けない。
旧lease、競合テーブルと移行APIは互換性のため残す。
入力不正や適用できない状態の操作は記録を保持し、保存失敗として扱う。

## 10. PWAとタイマー

- app shell、フォント、アイコン、静的アセットをprecacheする
- 認証レスポンスと個人APIレスポンスをCache Storageへ保存しない
- データはDexieへ明示保存する
- Service Worker更新はセッション中に強制reloadせず、終了後に更新を促す
- `navigator.storage.persist()`は設定画面から説明付きで要求する
- timerは残秒数ではなくdeadlineを保存する
- Screen Wake Lock APIはbest effortで利用する
- 音声は最初のユーザー操作で再生可能状態にし、MUTEと視覚フォールバックを持つ

## 11. 認証とセキュリティ

- GitHub OAuth Appを利用する
- 初期allowlistは環境変数に置くGitHub numeric user IDで判定する
- CookieはHttpOnly、Secure、SameSiteを設定する
- state/PKCEなどBetter Authの標準保護を無効化しない
- CSP、frame-ancestors、nosniff、referrer policyを設定する
- 書込みServer FunctionへCSRF対策とorigin検証を適用する
- ログイン、同期、import関連処理へレート制限を設ける
- エラーにSQL、token、個人データを含めない
- SentryのbeforeSendでユーザー値、メモ、重量、REP、URL query、request bodyを削除する
- SecretsはGitHub SecretsとCloudflare secretで管理する
- `.env`、`.dev.vars`、D1 dumpをGitへ保存しない

## 12. XLSX importer

CLI例:

```text
pnpm import:xlsx --file <path> --user <github-login> --dry-run
pnpm import:xlsx --file <path> --user <github-login> --apply
```

処理:

1. ファイル全体のhashを計算する
2. 必須sheetと固定領域を検証する
3. セルを正規化した中間モデルへ変換する
4. 日付、数値、RPE、種目参照の警告を集計する
5. dry-runではDBを書き換えずJSON形式の要約だけ表示する
6. applyではimport runと全データをbatchで登録する
7. 同じhashの成功済みimportを拒否する

個人データを含むfixtureは作らず、構造だけを再現した架空XLSX fixtureをテスト用に生成する。

## 13. インフラとデプロイ

### Cloudflare

- Worker: `setline`
- D1: 本番1つ、ローカルはWrangler管理
- URL: 初期は `workers.dev`
- Custom Domain: 任意、実利用開始前に再判断
- 設定の正本: `wrangler.jsonc`
- DB schemaの正本: Drizzle migrations

Freeプランの上限を超えた場合は処理停止を受け入れ、自動でPaidへ移行しない。

### Terraform

MVPでは採用しない。以下が必要になった時点で `infra/terraform` を追加する。

- 複数環境
- 独自DNSレコード群
- R2、KV、Queues、Durable Objects
- 複数Worker

導入時もWorkerコードはWrangler、DB schemaはDrizzleが管理し、同一リソースをTerraformとWranglerの両方で所有しない。

### Docker

- 本番はCloudflare workerdでありDockerを使用しない
- ローカルの正規経路はpnpm + Wrangler local D1とする
- 必要に応じてDev Container/Dockerfileを追加する
- Docker利用時もWrangler local modeをコンテナ内で実行し、別SQLite実装で代替しない

## 14. CI/CD

### pull request / push

1. `pnpm install --frozen-lockfile`
2. Biome check
3. TypeScript typecheck
4. Vitest
5. Playwrightの主要シナリオ
6. production build

### main deploy

上記がすべて成功した場合だけ:

1. remote D1 migrationの差分確認
2. migration適用
3. Wrangler deploy
4. smoke test

GitHub ActionsはUbuntu標準runnerだけを使う。Actionsは完全なcommit SHAへ固定し、`permissions: contents: read`を既定とする。Cloudflare tokenは対象account、Worker、D1に限定する。

## 15. 監視と費用

- Cloudflare標準ログと利用量メトリクス
- Sentry Developerで例外のみ収集
- 画面内に同期状態、未同期件数、最終成功時刻を表示
- ユーザー行動分析とSession Replayは導入しない
- GitHub Actionsの予算は0ドル、上限到達時に停止
- Artifactは必要最小限、短期保持
- Cloudflare/Sentryへ支払い方法を登録せずFreeで開始

必要アカウント:

- 既存GitHubアカウント
- Cloudflareアカウント
- Sentryアカウント
- GitHub OAuth App（GitHub内の設定であり別アカウント不要）

不要なアカウント:

- Google Cloud / Sheets API
- Auth0 / Clerk
- Vercel
- Terraform Cloud
- 外部DBサービス

## 16. テスト方針

### Unit

- 最良セット選択
- 上限REPによる増量
- セット番号別REP更新
- 2セッション連続未達による減量
- スキップと欠損の除外
- 左右REPと重量刻み
- Day/Week進行
- timer deadline計算

### Integration

- 認証とowner認可
- session snapshot
- mutation冪等性
- revision競合
- lease移行
- 論理取消と復元
- XLSX dry-run/apply/retry

### E2E

- iPhone相当のChrome/WebKit画面幅
- オフライン中の一連のセッション
- 再起動後の復元
- オンライン復帰後の同期
- PCダッシュボード
- キーボードとスクリーンリーダー向けラベル

実機iPhone Chromeで、ホーム画面追加、音声、バックグラウンド復帰、IndexedDB保持を手動確認する。
