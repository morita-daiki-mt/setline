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

過去実績に基づく増減量とウォームアップ生成はM5で追加した。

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

ウォームアップ用の`set_log.kind`とRPE不要の記録経路はM5でsnapshotからの生成に接続した。

根拠となる生成規則がない単一準備setをM4で作らず、M5で既存snapshotだけから決定論的に生成する。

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

- M6のIndexedDB、outbox、client mutation ID、端末間revision競合、lease
- M7の履歴一覧、完了後編集、分析グラフ
- 所定外の追加ワークセット
- 強度テクニック固有の入力とスーパーセット進行

M4の変更はまだmainへ反映していないため、TODOはActiveに残す。

## Day全体のスキップ

週に3回だけ実施する場合は、開始画面で残りのDayを選び、「このDayをスキップ」を開いて確定する。
たとえばW2でUPPER1、LOWER1、UPPER2を終えたあと、LOWER2をスキップするとW3のUPPER1が提案される。
前提は、有効なサイクルがあり、別のセッションを実施中でないことである。

保存には既存の部分完了を使う。
セッションを開始し、全セットを理由「その他」、メモ「Day全体をスキップ」で終了するため、実際の重量やREPを記録せずにDay進行へ数えられる。
履歴上の状態は部分完了で、各セットはスキップとして残る。
スキップしたセットは既存の推薦処理で実績から除外される。
誤操作した場合は直近のセッションを取り消すと、進行が再計算される。

開始画面は`src/components/workout.tsx`、保存処理は`src/offline/sync.ts`で変更した。
開始と部分完了の2操作をIndexedDBの1トランザクションで保存してから同期する。
これにより、保存途中の再読み込みで開始操作だけが端末に残ることを防ぐ。
独立したスキップ状態やDB移行を追加する案もあるが、今回は既存の全セットスキップと同じ意味を持つため採用しなかった。
オフラインでは保存済みの開始用データがあるDayをスキップでき、次Dayの取得には再接続が必要である。

検証には次のコマンドを実行した。
この環境では`pnpm`のリンクが切れていたため、同じ10.34.5を実行できる`corepack pnpm`を使用した。

```sh
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
PLAYWRIGHT_USE_PREVIEW=1 corepack pnpm exec playwright test --config /tmp/setline-skip.config.ts -g 'skips a whole Day'
```

lintとtypecheckは成功し、unitおよびintegration testは20ファイルの145件が成功した。
専用のintegration testは、W2で3回実施したあとのLOWER2スキップ、W3 UPPER1の提案、スキップ取消によるW2への復帰を確認する。
PlaywrightはPCとSPの2件が成功し、オフライン保存、再同期、再読み込み後のW3開始を確認した。
preview試験では本番ビルドも成功した。

Playwrightの一時設定は既存設定を継承し、ダウンロードできなかったChromiumの代わりにインストール済みのChromeを指定した。
テスト時の環境設定は終了時に元へ戻した。
ブラウザ試験全体、実機確認、本番deployは実施していない。
作業状況は[TODO](../TODO/M4_ONLINE_WORKOUT_SESSIONS_TODO.md)に残す。

### Orcaレビューで見つかった表示の不整合

独立レビューで、再接続後の表示更新と選択Dayの不整合の2件を確認し、修正した。
再接続の問題は、オフラインでの終了後に同期が成功しても、今日画面のデータを再取得していないために起きた。
`src/routes/index.tsx`で同期状態の変化を購読し、同期中から終了へ変わるときにloaderを再実行する。
通知のたびに取得する方法は、同期中の不要な通信を増やすため採用しなかった。

選択の問題は、推奨Dayと週が変わらない順序外スキップで起きた。
選択中のDayが候補から消えても内部の値に残り、画面に表示された先頭Dayと送信するDayがずれていた。
開始画面で選択値が未完了Dayに含まれるか確認し、含まれない場合は推奨Dayか先頭Dayを使う。
セレクト、説明、保存処理が同じ値を参照するため、補正前の値が送信されない。

再接続の不具合は、既存E2Eから最初の再読み込みを省いた一時テストで修正前の失敗を確認した。
正式なE2Eも再読み込み前に次週表示を検証するよう変更し、順序外スキップの連続操作を追加した。

```sh
PLAYWRIGHT_USE_PREVIEW=1 corepack pnpm exec playwright test --config /tmp/setline-skip.config.ts -g 'skips a whole Day|keeps the selected Day valid'
```

preview構成でPCとSPの計4件が成功した。
lint、typecheck、全145テストも再実行して成功した。
本番deployと実機確認は行っていない。

修正後のOrca再レビューは、前回2件の解消と追加指摘なしを確認し、コミット可と判定した。
コミット時は別件の未コミット変更を除外し、今回の差分だけをHEADへ適用した一時ディレクトリでも検証した。
同じlint、typecheck、testに加え、開始ディレクトリをその一時ソースへ変更したpreview構成のPlaywrightを実行し、全140テストとPC、SPのE2E 4件が成功した。
作業ツリー全体の145件との差は、コミットへ含めない既存の別件テストによる。

## トレーニングの開始とセットの記録

スマホの開始画面は元の配置に戻した。
今日のメニューの下に円形の「START」があり、その下に体重・睡眠時間・倦怠度の入力欄が並ぶ。
体調入力欄の上の罫線を外し、体重と睡眠時間の単位はホイールの数値にだけ付けた。

PCでは種目ごとに枠を残し、セット間を細線で区切った。
推薦重量と回数を太字で示し、根拠や前回実績より先に読めるようにした。
変更は `src/components/workout.tsx` の表示に限り、推薦計算や保存処理は変えていない。

ローカルの通常設定ではトップページがHTTP 500を返したため、別ディレクトリにテスト用設定を置き、ローカルD1にマイグレーションを適用した。
`PLAYWRIGHT_USE_PREVIEW=1 pnpm test:e2e e2e/workout.spec.ts -g '320px|online workout state|SP workout flow'` で、狭い画面でのキーボード操作、PCの記録操作、スマホの終了までの3件が通った。

### 計測しながら実績を調整する

スマホの計測画面で「重量・REP・RPEを調整」を開くと、選択中の値より下の候補が画面外に隠れていた。
セット番号と「計測中」を横に並べ、円形ボタンの上下の余白を16pxにした。
ホイールの見出しは中央に揃えた。
単位は各候補に付いているので、見出しには項目名だけを残した。

Playwrightのスマホ用テストで調整欄のスクリーンショットを比較し、下の候補も読めることを確認した。
同じテストに、重量ホイールが画面内に収まることを確認する検証を加えた。

変更後に `pnpm lint`、`pnpm typecheck`、`pnpm test` が通った。単体テストは148件だった。
テスト用のコピーで `PLAYWRIGHT_USE_PREVIEW=1` を指定し、リポジトリのE2E全6ファイルを実行した。
本番用ビルドが成功し、46件が通った。画面別などの条件で14件がスキップされた。

## セッション詳細の読み込み

`src/server/workout-functions.ts` の `loadWorkout` は、各種目にセットとテクニックを対応づけて返す。
以前は種目ごとに全件を走査していた。
現在は `Map.groupBy` でセッション内の種目 ID ごとにまとめ、各種目に対応する記録だけを取り出す。

この処理は SQL が返す順序を維持する。
記録がない場合は空の配列を返し、取り込んだ記録には元のセルの情報を付ける。

## 画面幅に応じた入力欄

スマホとデスクトップでは、開始する Day のラベルとおすすめ表示の有無が異なる。
`src/components/workout.tsx` の `daySelect` がこの違いを扱い、選択肢の生成、保存中の操作制限、選択を変えたときのエラー解除を共有する。

セットのスキップでは、どちらの画面でも「その他」を選んだときだけメモが必要になる。
理由とメモの入力欄とボタンを無効にする条件をまとめ、デスクトップの E2E でメモの入力前後にボタンの状態が変わることを確認した。

## E2E のデータ準備

テスト用データの投入と各シナリオの初期設定で、同じローカル D1 を使う。
`e2e/support/auth.ts` の `runFixtureSql` にデータベースの指定と CLI の引数をまとめた。
`e2e/workout.spec.ts` では各テストに必要な SQL をその場で確認できる。

共通化前の13か所と実行時に渡す SQL を照合し、すべて一致した。
初回表示直後にセッションを開始する認証と履歴のシナリオは、次のコマンドで5回ずつ実行し、10件とも成功した。

```sh
PLAYWRIGHT_USE_PREVIEW=1 PLAYWRIGHT_PORT=3029 pnpm test:e2e \
  e2e/auth-boundary.spec.ts e2e/workout.spec.ts --project=desktop \
  --grep 'rejects a workout mutation without|shows a completed workout in history' --repeat-each=5
```

[共通処理の検証](M7_HISTORY_AND_ANALYTICS.md#共通処理の検証)と同じ手順で、認証 URL とローカル D1 の保存先をテスト用に設定した。
