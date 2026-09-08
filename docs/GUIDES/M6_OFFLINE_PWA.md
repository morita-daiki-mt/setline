# M6: オフラインPWA

## 概要

M6では、通信が切れた状態でも進行中のトレーニングを端末へ保存し、通信復帰後にサーバーへ同期できる基盤を追加しました。

IndexedDBには、最後に取得したdashboard、進行中sessionのsnapshot、送信待ちmutation、競合、端末識別子を保存します。

Service Workerはアプリの静的アセットだけをprecacheし、認証情報や個人APIレスポンスをCache Storageへ保存しません。

## 実装したこと

### クライアント保存と同期

[`src/offline/indexed-db.ts`](../../src/offline/indexed-db.ts)にDexie 4のデータベースを追加しました。

`bootstrap`、`activeSession`、`outbox`、`conflicts`、`meta`の5テーブルを使い、画面再読み込み後もsessionのrevisionとRESTの`restEndsAt`を復元します。

[`src/offline/sync.ts`](../../src/offline/sync.ts)は`clientMutationId`、`deviceId`、`entityType`、`entityId`、`baseRevision`を持つmutation envelopeを作り、online復帰またはvisibility復帰時に送信します。

同じmutationの再送はサーバー側の`sync_mutation`で既存結果を返し、revision競合は`sync_conflict`へ隔離します。

未同期mutationがある間は、サーバーから取得したdashboardで端末のsnapshotを上書きしません。
送信順には単調増加するsequenceを使い、100件ずつ送信します。
送信中に追加した記録も、同じ送信処理で順次取得します。

### サーバー境界

[`src/server/offline-functions.ts`](../../src/server/offline-functions.ts)のbootstrap、sync、lease移行エンドポイントは、既存の`ownerMiddleware`とZod validatorを必ず通ります。

所有者は認証コンテキストから取得し、クライアントの`ownerId`は入力として受け付けません。

deviceの所有者確認、sessionのownerスコープ、入力形式検証、client mutationのdevice一致検証、base revisionのCASを同期境界に適用しています。

業務更新、mutationの適用済み記録、leaseのrevision更新を同じD1 batchへ含めます。
DB内部障害は競合として処理せず、端末のoutboxを残して再試行します。
引継ぎはsessionとleaseのrevisionを同時に進めるため、旧端末がすでに読み出したrevisionからの更新も失敗します。
取消と復元を含む画面の更新操作はoutbox経由に統一しました。

### PWAと更新

[`vite.config.ts`](../../vite.config.ts)で`vite-plugin-pwa`にmanifest生成を任せ、[`scripts/generate-pwa-sw.mjs`](../../scripts/generate-pwa-sw.mjs)でビルド済みのハッシュ付き静的アセットをapp shellとして列挙します。

生成Service WorkerはGETの静的アセットだけをキャッシュし、アプリ内に進行中sessionがある間はwaiting workerを適用してreloadしません。

更新はsession終了後にユーザーへ通知し、ユーザー操作で`SKIP_WAITING`を送って反映します。

通信できない場合は、個人情報を含まない`offline.html`を返します。
[`src/client.tsx`](../../src/client.tsx)はこのHTMLを識別し、SSRのhydrationを待たずにIndexedDBから画面を起動します。
キャッシュしたHTMLには配信元のリダイレクト履歴が付く場合があるため、本文とヘッダーからResponseを作り直して返します。
静的アセットの照合はprecache対象に限定し、リクエストヘッダーの違いによるキャッシュミスを避けます。
ビルドごとにキャッシュ名を変え、新しいworkerの有効化時に旧キャッシュを削除します。

## 採用理由と代替案

Dexieと`vite-plugin-pwa`はM6の設計書で採用済みの依存だけを追加しました。

D1を正本にし、IndexedDBを端末キャッシュと送信待ちqueueに限定することで、複数端末の同期と競合をサーバー側で管理できます。

認証済みページのHTMLやAPIレスポンスをCache Storageへ保存する方式は採用していません。
保存するHTMLは、ビルド時に作る個人情報のない起動用ページだけです。

TanStack StartのclientとSSRの二重ビルドでは、今回の構成で`vite-plugin-pwa`からService Workerを直接出力できなかったため、ハッシュ付きapp shellの列挙だけを小さなビルドスクリプトに分離しました。

## 検証コマンド

次のコマンドを実行しました。

```sh
pnpm db:generate
pnpm db:migrate:local
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm db:migrate:local`はM6のmigrationを含めて成功しました。

`pnpm typecheck`、`pnpm lint`、`pnpm build`は成功しました。

`pnpm test`は13ファイル、75テストが成功しました。

`pnpm build`後に`dist/client/sw.js`が生成され、manifestとclient assetsがapp shellへ含まれることを確認しました。

## 未確認事項

iPhoneのChromeからホーム画面へ追加した実機PWAの起動、強制終了後の復元、バックグラウンド復帰はこの環境では確認していません。

desktopのPWA E2Eでは、オフライン再起動、snapshot復元、セット記録、通信復帰後の再試行と重複なしを確認しました。
完全オフラインでの開始から部分完了、同期までのケースも追加しました。
既存のワークアウト操作と未認証時のログイン遷移を合わせ、desktopとmobileの計8件が成功しました。
実行コマンドは`PLAYWRIGHT_USE_PREVIEW=1 PLAYWRIGHT_PORT=3012 pnpm test:e2e --project=desktop --project=mobile`です。
mobileはChromiumでiPhone相当の画面サイズを再現したもので、iPhone実機の確認とは異なります。

Playwrightで再読み込み後の`navigator.onLine`が実際の切断状態と一致しない場合があるため、このケースでは失敗表示から再試行する導線も検証しています。
当初のnavigation失敗はPlaywrightの制約ではなく、HTMLのリダイレクト履歴と静的アセットのキャッシュ照合を修正して解消しました。

実機での端末引継ぎ、OSによる強制終了、バックグラウンド復帰は未確認です。

## 次の作業

実機iPhoneでホーム画面起動、オフライン開始から完了、強制終了後のREST復元、別端末へのlease移行を確認します。
