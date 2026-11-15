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

同じmutationの再送はサーバー側の`sync_mutation`で既存結果を返します。
古いrevisionからのセット保存も適用し、後から保存された値を採用します。

未同期mutationがある間は、サーバーから取得したdashboardで端末のsnapshotを上書きしません。
送信順には単調増加するsequenceを使い、1件ずつ送信します。
送信中に追加した記録も、同じ送信処理で順次取得します。

### サーバー境界

[`src/server/offline-functions.ts`](../../src/server/offline-functions.ts)のbootstrap、sync、lease移行エンドポイントは、既存の`ownerMiddleware`とZod validatorを必ず通ります。

所有者は認証コンテキストから取得し、クライアントの`ownerId`は入力として受け付けません。

deviceの所有者確認、sessionのownerスコープ、入力形式検証、client mutationのdevice一致検証を同期境界に適用しています。

業務更新、mutationの適用済み記録、leaseのrevision更新を同じD1 batchへ含めます。
DB内部障害は競合として処理せず、端末のoutboxを残して再試行します。
端末のleaseを理由とする保存拒否は行いません。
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

実機iPhoneでホーム画面起動、オフライン開始から完了、強制終了後のREST復元、複数端末からの保存を確認します。

## 端末間の後勝ち保存への変更

複数端末から同じセットや履歴を保存した場合、サーバーへ後から保存された値を採用する。
オフラインで先に入力した操作でも、後から同期されれば既存の値を上書きする。
端末の時計で順序を比較しないため、時計のずれは勝者判定に影響しない。

既存の認証済みowner境界と入力検証を前提に、同期時のlease取得と、セット保存およびセッション操作の古いrevisionによる拒否を削除した。
同じセットへの完了、スキップ、Undoは現在の状態へ適用し、履歴編集もクライアントのrevisionを条件にしない。
書き込みと従属更新は引き続き同じD1 batchに含め、再送はclientMutationIdで適用済み結果を返す。
終了済みセッションへのセット入力など、適用できない状態や不正入力の拒否は残る。

画面から競合バナーと編集権の引き継ぎ表示を削除した。
適用できない同期操作は端末の記録を保持し、保存失敗として案内する。
既存の競合データ、leaseテーブルと旧移行APIは互換性のため残し、過去に隔離された操作の自動再適用は行わない。

表示だけを消す方法では保存が拒否され続けるため、共通の保存関数まで変更した。
端末時刻で更新を選別する方式や手動マージ画面は追加していない。
作業書は[端末間の後勝ち保存](../TODO/M6_LAST_WRITE_WINS_TODO.md)に置く。

今回の検証はNode.js 24と既存の依存関係を使い、次のコマンドで実施した。

```sh
corepack pnpm test
corepack pnpm typecheck
corepack pnpm lint
WRANGLER_LOG_PATH=/tmp/setline-wrangler-build.log corepack pnpm build
git diff --check
```

テストは20ファイル、136件が成功し、型チェック、lint、ビルドと差分の空白検査も成功した。
別端末の古いrevisionと入力時刻からの上書き、完了とスキップの相互上書き、Undo、履歴編集、重複送信を確認した。
ビルド時のログはsandboxで書き込める一時ディレクトリへ指定した。
ブラウザE2Eと実機での複数端末操作は今回実行していない。

### レビューで見つかった同時保存の修正

同じ操作を再送しても、一度保存された内容を再適用してはいけない。
処理中のリクエストが長く停止すると、再送側へ処理権が移り、停止していた元のリクエストも後から再開する場合がある。
そこで、処理開始時刻と未適用状態を業務更新と同じbatchの先頭で検査する。
処理権が変わった場合は既存のNOT NULL制約でbatchをrollbackし、適用済み結果または処理中状態を読み直す。
適用失敗の保存にも同じ検査を置き、古いリクエストが成功結果を失敗結果で上書きすることを防ぐ。
新しいDBテーブルや移行は追加していない。

セットのskipとUndoでは、解除対象のRESTをbatch内のset_logから取得する。
読み取り後に同じセットが別端末で完了しても、その完了で始まったRESTを取り消せる。
別セットのRESTは維持する。

一時停止、REST調整、終了、取消と復元には、読み取り時点のrevisionによる内部の整合性検査を残す。
その検査に失敗しても、セッションの状態が変わっていなければ最新の値を読み直し、最大3回まで保存を試す。
同時に終了や取消が行われて状態が変わった場合は、元の状態を前提とする操作を再適用しない。
3回で保存できない場合は再送可能なエラーとして扱い、恒久的な失敗として確定しない。

適用できなかった操作はIndexedDBに残し、再試行とアプリ復帰の際にも失敗件数を読み直す。
画面の「サーバーに保存できなかった記録」から入力内容を確認できる。
未同期操作がない場合は再試行ボタンを出さず、自動再送されない記録であることを説明する。
端末間のrevision差による保存拒否と編集権の引き継ぎは復活させていない。

レビュー修正後は、前掲のコマンドで20ファイル、141テスト、型チェック、lint、ビルドと差分の空白検査が成功した。
新規テストは元の同期リクエストの遅延再開、skipとUndoのREST解除、一時停止とセット保存の同時実行、再試行および再読み込み後の失敗記録保持を扱う。
既存の終了と取消の同時実行テストにより、状態が変わった操作の従属更新を適用しないことも確認した。
並行実行はSQLiteを使ったD1アダプターでbatch直前に別操作を挿入し、60秒の処理権の期限は作成時刻の変更で再現した。
ブラウザE2E、本番D1と実機での同時操作は未確認である。

### セット編集とREST調整の整合性

セットの重量やREPを編集している間に、別端末でRESTを延長することがある。
編集が読取時点の古いREST期限をセットだけへ書き戻すと、セッションとの期限が一致しなくなる。
その後のskipとUndoでも解除対象のRESTを判定できなくなるため、セット編集ではUPDATE実行時点の期限を維持する。
重量、REP、RPEは従来どおり後から保存された値を採用する。

回帰テストでは、編集batchの直前に実際のREST延長を挿入する。
編集後もセッションとセットの両方が30秒延長した期限を持ち、その後のskipとUndoで両方の期限が消えることを確認した。

作業ツリーの`corepack pnpm test`は20ファイル、143テストが成功し、型チェックとlintも成功した。
別件の差分を含めないコミット対象の状態を一時ディレクトリへ切り出し、同じテスト、型チェック、lintと`WRANGLER_LOG_PATH=/tmp/setline-lww-commit-build.log corepack pnpm build`を実行した。
切り出した状態は20ファイル、138テストと各チェックが成功した。
テスト数の差は今回のコミットに含めない週別目標などの変更に由来する。
ブラウザE2E、実機と本番D1での並行操作は未確認である。
