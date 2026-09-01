# M4 セッションのオンライン版

## 1. できるようになったこと

M4で、確定済みサイクルから次のDayを開始し、オンライン接続中にセット実績を記録できるようにした。

ユーザーは種目を所定順以外でも進められ、推薦値どおりならRPEを1回選ぶだけでワークセットを完了できる。

通常REPと左右REP、重量、RPE、理由付きスキップを記録し、完了後はdeadline式のREST timerを表示する。

セッションは一時中断、再開、完了、部分完了、取消、復元に対応する。

完了または部分完了したDayだけを進行へ数え、取消済みセッションは現在Weekと次Dayの計算から除外する。

## 2. 前提条件

- Node.js 24以上
- pnpm
- Wranglerが管理するlocal D1
- M2で追加したBetter Authと`ownerMiddleware`
- M3で確定したactive cycleとWeek 1 target

M4はM3のWeek 1 targetを後続Weekへ据え置いて使う。

過去実績に基づく増減量とウォームアップ生成はM5で追加する。

## 3. DBモデル

[`src/db/schema.ts`](../../src/db/schema.ts)へ次のtableを追加した。

- `workout_session`：所有者、cycle、Week、Day、状態、開始・終了時刻、REST deadline、revision
- `session_readiness`：体重、睡眠、疲労
- `session_exercise`：exercise、slot、推薦値のsnapshotと進行状態
- `set_log`：種別、順序、推薦値、実績値、左右REP、RPE、REST、skip理由
- `session_review`：クイックレビューとメモ
- `tombstone`：取消前状態、取消理由、取消・復元時刻

生成した[`drizzle/0005_quick_master_chief.sql`](../../drizzle/0005_quick_master_chief.sql)がセッション関連tableとindexを追加する。

ownerごとのactive sessionと、cycle・Week・Dayごとの非取消sessionはpartial unique indexで1件に制限する。

[`drizzle/0006_first_morg.sql`](../../drizzle/0006_first_morg.sql)は、競合したD1 batchの従属更新を勝者へだけ結び付ける`operationId`を追加する。

`operationId`はサーバー内部の一時的な操作識別子であり、M6のclient mutation IDやオフライン冪等化を先取りするものではない。

## 4. Server Functions

実装は[`src/server/workout-functions.ts`](../../src/server/workout-functions.ts)に置いた。

公開するServer FunctionはすべてM2の`ownerMiddleware`とZod validationを通り、SQLでもsession由来のowner IDを照合する。

### `getWorkoutDashboard`

active session、active cycle、現在Weekの完了Day、次Day候補、直近の完了または取消sessionを返す。

次Dayは未完了Dayのうち所定順で最初のものとするが、開始画面では別の未完了Dayも選べる。

active cycleまたはsessionがある場合、トップ画面のloaderは未使用のcycle draftを取得しない。

この分岐により、M3のdraft照会とM4のdashboard照会を合算してD1 Freeのquery上限を超えないようにした。

### `startWorkout`

選択Dayがactive cycleのprogramに属し、現在Weekで未完了であることを確認する。

開始時点のexercise、slot、推薦値を`session_exercise`へ保存し、所定ワークセットを`set_log`へ作る。

targetはselectionと同じqueryで取得し、exercise行とset行は`json_each`による2本のbulk INSERTで保存する。

M3上限の1 slot 50 setsでも開始処理は10 query以下に収まる。

### `recordSet`

完了、理由付きskip、Undoを扱う。

ワークセット完了にはRPEが必要で、重量は0〜1000kgかつexerciseの最小刻みへ一致し、REPは0〜100の整数でなければならない。

入力省略時はsnapshotの推薦重量と推薦REPを使うため、推薦どおりならRPEの選択だけで保存できる。

左右種目では左REPと右REPを別々に保存する。

session revisionのCAS、set更新、sessionのREST更新、exercise状態更新は1つのD1 batchへ置く。

batch途中で失敗した場合は全更新がrollbackされ、setだけが完了する中間状態を残さない。

Undoは対象setが開始したRESTだけを消し、後から完了した別setのRESTは維持する。

### `updateWorkout`

RESTの±30秒、終了、一時中断、再開、完了、部分完了、取消、復元を扱う。

各状態変更は読み取ったrevisionを条件にsessionを先頭でCASし、成功時に生成した`operationId`へ後続SQLを従属させる。

同じrevisionから複数操作が競合しても、敗者のreview、tombstone、REST更新は保存されない。

完了、部分完了、取消、復元では、現在の非取消実績からcycle進行を再計算するrecursive CTEの単一UPDATEを同じbatchへ含める。

このため、sessionだけが終端状態になってDayまたはWeek進行が古いまま残ることはない。

別のactive cycleがある状態では、旧cycleを再active化する取消を409で拒否する。

## 5. 画面の流れ

画面は[`src/components/workout.tsx`](../../src/components/workout.tsx)と[`src/routes/index.tsx`](../../src/routes/index.tsx)へ追加した。

active cycleがあると、現在Week、次Day候補、任意のコンディション入力、開始操作を表示する。

開始後は全exerciseとsetを同じ画面に表示するため、ユーザーは任意の種目から記録できる。

RPEボタンは推薦重量と推薦REPを使って即時保存し、REST timerを開始する。

RESTはdeadlineから残り時間を再計算し、±30秒、MUTE、今すぐ開始、次setの重量とREPを表示する。

最初のpointerまたはkeyboard操作でWeb Audioを利用可能にし、deadline到達時は文言、`aria-live`、短い音で1回通知する。

痛みをskip理由に選んだ場合は診断を行わず、無理な再開を避ける注意文を表示する。

すべてのsetが完了またはskip済みなら通常完了でき、未処理setがあれば理由を選んで部分完了できる。

直近の完了または部分完了sessionは理由付きで取消でき、取消済みsessionは復元できる。

## 6. 採用した境界と代替案

RESTは残秒数を毎秒保存せず、D1へdeadlineだけを保存する。

残秒数方式は再読込やbackground復帰でずれるため採用しなかった。

セッション開始ではsetごとのINSERTを並べず、標準のSQLite JSON関数でbulk INSERTする。

個別INSERTは実装が単純だが、M3で許可した最大set数がD1 Freeの1 invocationあたりquery上限を超えるため採用できない。

状態競合には新しいtransaction libraryを追加せず、D1 batch、revision、サーバー生成`operationId`を使う。

M6では端末由来のclient mutation ID、revision競合UI、outboxを別途追加する。

ウォームアップ用の`set_log.kind`とRPE不要の記録経路は用意したが、通常開始時にはウォームアップを生成しない。

根拠となる生成規則がない単一準備setをM4で作ると、M5の推薦エンジンと二重定義になるためである。

## 7. 検証結果

次のコマンドを実行した。

```sh
pnpm db:generate
pnpm db:migrate:local
pnpm lint
pnpm typecheck
pnpm test
pnpm build
PLAYWRIGHT_PORT=3001 pnpm test:e2e
pnpm exec drizzle-kit check
git diff --check
```

unitとintegration testは12 files、38 testsが成功した。

integration testでは任意種目順、推薦値の1タップ完了、左右REP、ウォームアップのRPE不要完了、REST調整、古いsetのUndo、理由付きskip、全状態遷移、Day・Week進行、取消除外、復元、owner分離を確認した。

さらに50-set開始のquery数、同一取消の競合、REST終了と調整の競合、set batchと進捗再計算のrollbackを確認した。

E2Eはfixtureを各workout testの開始時に戻し、desktopとiPhone 13相当のmobileで未認証redirectとオンラインセッション遷移の4 testsが成功した。

`0005`と`0006`は既存local D1とfreshなE2E用D1へ適用した。

remote D1へのmigrationとdeployは実行していない。

## 8. サブエージェントレビュー

Round 1では、旧cycle取消の部分commit、完了とUndoの競合、古いsetのUndoによる別REST消去、未実装の終了音、数値上限不足を修正した。

Round 2では、開始時のD1 query超過と、CASより前に従属行を書き換えるbatch順序を修正した。

開始処理をJOINとbulk INSERTへ集約し、CASをbatch先頭へ移した。

Round 3では、トップ画面loaderのD1 query合算、同一操作競合による従属行上書き、set更新の別commit、進捗再計算の別commitを修正した。

server operation IDを追加し、set記録と進捗再計算をそれぞれ同じD1 batchへ統合した。

Round 4では、複数setのRPEボタンを区別できるよう、種目名、set番号、RPEをaccessible nameへ追加した。

旧cycle取消と新cycle開始が競合した場合のunique違反は、batch rollback後に409として返すようにした。

Round 5では、期限切れRESTへ`+30秒`を押した場合に現在時刻から30秒を追加するようdeadline計算を修正した。

カウントダウンの毎秒読み上げを止め、0秒へ到達したときだけ`output`で通知するようにした。

5回のレビューで指摘されたMUSTはすべて修正した。

## 9. 未実装

- M5の過去実績比較、増量、減量、セット番号別推薦、ウォームアップ生成
- M6のIndexedDB、outbox、client mutation ID、端末間revision競合、lease
- M7の履歴一覧、完了後編集、分析グラフ
- 所定外の追加ワークセット
- 強度テクニック固有の入力とスーパーセット進行

M4の変更はまだmainへ反映していないため、TODOはActiveに残す。
