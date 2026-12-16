# M3 種目、プログラム、サイクル

## 1. できるようになったこと

M3で、ユーザーが自分の種目とプログラムを登録し、サイクル開始前に種目枠とWeek 1目標を確定できるようにした。

前サイクルがある場合は、同じslotに設定された選択肢だけを継承する。

確定時には種目、Day、slot、rule、プログラムの設定をsnapshotとして保存するため、その後にmasterを編集しても確定済みサイクルの処方値は変わらない。

M4のセッション開始とM5の推薦計算は追加していない。

## 2. 前提条件

- Node.js 24以上
- pnpm
- Wranglerが管理するlocal D1
- M2で追加したBetter Authと`ownerMiddleware`

購入教材の固有データ、Privateデータ、seedは使わず、画面からユーザーが入力する。

## 3. DBモデル

[`src/db/schema.ts`](../../src/db/schema.ts)へM3のtableを追加した。

- `exercise`：所有者、名称、重量形式、kg単位、最小刻み、メモ、参照URL
- `program`：所有者、名称、週数、Day数、状態
- `program_day`：プログラム内の順序と表示名
- `exercise_slot`：セット数、REP範囲、目標RPE、休憩範囲、rule
- `intensity_rule`：対象Week、入力形式、進行除外条件、定義
- `slot_option`：slotで選べるexercise
- `cycle`：所有者、プログラム、開始日、Week、状態、前サイクル
- `cycle_slot_selection`：cycleごとのexercise選択と設定snapshot
- `cycle_target`：Weekごとの重量、REP、目標RPE、承認状態、target snapshot

重量は小数誤差を避けるためグラム単位の整数で保存し、画面ではkgへ変換する。

生成したmigrationは[`drizzle/0001_great_micromacro.sql`](../../drizzle/0001_great_micromacro.sql)、[`drizzle/0002_solid_night_nurse.sql`](../../drizzle/0002_solid_night_nurse.sql)、[`drizzle/0003_spotty_galactus.sql`](../../drizzle/0003_spotty_galactus.sql)、[`drizzle/0004_round_pet_avengers.sql`](../../drizzle/0004_round_pet_avengers.sql)である。

`0004_round_pet_avengers.sql`では、既存cycleへ追加できるnullableな`clientMutationId`列と、ownerごとの再送を一意にするindexを追加した。

## 4. Server Functions

Server Functionの実装は[`src/server/cycle-functions.ts`](../../src/server/cycle-functions.ts)に置いた。

各関数へM2の`ownerMiddleware`を適用し、SQLの所有者条件にもsession由来のowner IDを使う。

### `createCycleDraft`

`GET`で所有者のexerciseとprogramを取得し、指定programのDay、slot、option、ruleを返す。

最新の所有者cycleがあれば、前回のslot選択とWeek 1 targetを候補にする。

前回のexerciseが現在slotのoptionにない場合は継承せず、行を「未設定」として返す。

### `manageExercise`

`POST`でexerciseを新規作成または所有者が持つ行だけ更新する。

入力はZodで名称、重量形式、kg単位、最小刻み、メモ、URLを検証する。

### `createProgram`

`POST`でprogram、Day、slot、optionを一度に登録する。

参照するexerciseとruleが同じownerのものかをDBで確認してから、D1 batchへ書き込む。

slotのREP範囲と休憩範囲も入力schemaとDB側の処理で確認する。

### `manageIntensityRule`

`POST`でruleを新規作成または更新する。

対象Weekの範囲、入力形式、進行除外条件を保持し、slotへ参照させる。

### `confirmCycle`

`POST`で全slotに選択があること、選択exerciseがそのslotのoptionであること、targetのREPと重量が有効であることを確認する。

重量は選択exerciseの最小刻みへ一致するグラム値だけを受け付ける。

同じownerで同じ`clientMutationId`を再送した場合は、payloadを差し替えず、初回に確定したcycleの結果を返す。これは逐次・同時の再送で同じである。

確認後にcycle、slot selection、Week 1 targetをD1 batchで作成する。

`cycle_slot_selection.snapshot`にはexercise、slot、rule、program、Dayの値を保存し、`cycle_target.snapshot`にはその選択とtargetを保存する。

このため、exercise masterやprogramを後から変更しても、保存済みsnapshotのJSONは変わらない。

## 5. 画面の流れ

画面は[`src/routes/index.tsx`](../../src/routes/index.tsx)に追加した。

初回は種目を登録し、Day 1とslot 1つを持つ最小programを作成できる。

programが表示されると、各slotへ選択候補と「未設定」を表示する。

前サイクルから継承した行には「前回から継承」を表示する。

継承後に別exerciseへ差し替えた行には「変更」を表示する。

選択済みexerciseの重量形式、最小刻み、メモ、参照URLは行内の確認と編集フォームから変更できる。

Week 1の重量、REP、目標RPEを行ごとに確認して修正し、「サイクルを確定する」を押す。

未設定行や範囲外のtargetがある場合は確定せず、該当する入力を修正する。

確定後はcycle IDを表示するが、トレーニング開始操作はM4まで提供しない。

初回確定後も、画面上部の「設定を追加」から種目と別プログラムを追加できる。

追加フォームは初回setupと同じ`ExerciseForm`と`ProgramForm`を再利用する。

複数Dayや複数slotを編集する汎用program builderはM3の範囲へ含めていない。

## 6. 実行したコマンド

schemaからmigrationを生成した。

```sh
pnpm db:generate
```

`0001_great_micromacro.sql`ではM3の9 tableを追加し、`0002_solid_night_nurse.sql`でruleの明示列を追加した。

`0003_spotty_galactus.sql`では既存の`program_slot`を`exercise_slot`へrenameし、ownerごとのactive cycleを1件に制限するpartial unique indexを追加した。

`0004_round_pet_avengers.sql`では、cycle確定の再送を同じcycleへ戻すためのnullableな`clientMutationId`列と、ownerとの複合unique indexを追加した。

既存のlocal D1を削除せず、renameとindex追加を前進migrationとして適用する。

Round 1で既存local D1へmigrationを適用した。

```sh
pnpm db:migrate:local
```

Round 1時点の`0003`は29 commandsが成功し、既存local D1を削除せずに適用できた。

最初の`0002`適用はsandboxのログ書込みと127.0.0.1 listenがEPERMになったため終了し、権限付きの同じコマンドで成功させた。

raw D1の列名を実DBで確認した。

```sh
pnpm exec wrangler d1 execute setline --local --command "SELECT name, sql FROM sqlite_master WHERE type = 'table'"
```

M2のschemaがcamelCase列を使っているため、Server Functionのprepared SQLもcamelCase列へ揃えた。

小さなD1操作は既存runtimeへ合わせたprepared SQLを使い、別のrepository abstractionや依存を追加しなかった。

Drizzleのquery builderへ全処理を移す案もあるが、owner条件とsnapshot作成を同じ処理で確認できるため今回のD1 batch実装を採用した。

## 7. 検証結果

```text
pnpm lint       成功
pnpm typecheck  成功
pnpm test       9 files / 25 tests passed
pnpm build      client / server build成功
PLAYWRIGHT_PORT=3001 pnpm test:e2e  desktop / mobile の2 tests passed
```

domain testでは初回の未設定、互換optionの継承、非互換optionの解除、枠の差し替え、snapshot不変、owner分離、REP範囲、重量刻みを確認した。

integration testではFKを有効にした`DatabaseSync`へ`0000`から`0002`を適用し、fixture data投入後の`0003`と`0004`をtransaction内で適用した。`exercise_slot`へのrename、dependent tableのFKとdata保持、`foreign_key_check` 0件、初回、継承、差し替え、snapshot不変、active一意、validation 400、同時確定409、同一`createdAt`でのactive継承を確認した。

入力testでは重量形式、kg単位、URL、RPE候補、slot範囲、rule範囲のvalidationを確認した。

E2EはM2から継続する未認証redirectをdesktopとmobileで確認した。

remote D1へのmigrationとdeployは実行していない。

Round 3では既存local D1を削除せず、未適用だった`0004`だけを`pnpm db:migrate:local`で適用した。3 commandsが成功し、`cycle_owner_client_mutation_uq`、`PRAGMA foreign_key_check` 0件、0000から0004までのmigration記録を確認した。

freshな一時local D1へ`0000`から`0004`を適用し、追加したunique index、`PRAGMA foreign_key_check`、migration記録を確認した。

```sh
pnpm exec wrangler d1 migrations apply setline --local --persist-to /private/tmp/setline-m3-fresh --config wrangler.jsonc
```

## 8. サブエージェントレビュー

Round 1では次のMUSTを確認し、実装とintegration testへ反映した。

- ownerごとの`status = 'active'` cycleをpartial unique indexで1件に制限し、次cycleの確定では既存activeのcompleted更新と新activeのinsertを同じD1 batchへ置いた。
- 同時確定によるunique制約違反を409へ変換し、画面の確定ボタンを送信中と成功後に無効化した。
- `validateTarget`の`Error`をconfirm coreで400 Responseへ変換した。
- Server Function handlerが呼ぶ`confirmCycleForOwner`と`makeCycleDraft`をexportし、実migrationを適用した`DatabaseSync` adapterで初回、継承、差し替え、owner分離、snapshot不変、active一意、validation 400、同時確定409を検証した。
- 正本のtable名に合わせて`exercise_slot`へ統一し、既存local D1をrenameする前進migrationを追加した。
- ruleの`definition`を入力schemaで空文字不可とし、既存の空文字もsnapshotへ保持するようnull判定へ揃えた。

Round 2では次のMUSTとSHOULDを確認し、実装とintegration testへ反映した。

- D1のtransaction内では`PRAGMA foreign_keys=OFF`が切り替わらないため、`0003`のtable rebuildを`defer_foreign_keys`へ置き換え、dependent tableを先に一時tableへ移してから`exercise_slot`をrenameするよう修正した。
- FKを有効にした`DatabaseSync`へ`0000`から`0002`を適用し、fixture dataを投入してから、`BEGIN`内で`0003`を適用するmigration testを追加した。
- cycle draftの継承元をactive cycle優先へ揃え、同じ`createdAt`のcompleted cycleがあってもactive cycleのselectionとtargetを継承することを確認した。
- 409競合を入力エラーと区別して表示し、確定成功後はcycle設定fieldsetを編集できない状態にした。
- `pnpm exec vitest run src/server/cycle-functions.integration.test.ts`、`pnpm lint`、`pnpm typecheck`、`pnpm build`、`PLAYWRIGHT_PORT=3001 pnpm test:e2e`、`git diff --check`を再実行した。

Round 3では次の指摘を修正し、再送とD1境界のテストを追加した。

- Server Functionが返すraw `Response`を共通helperでunwrapし、400、404、409を成功表示へ進めないようにした。
- `confirmCycle`へ必須の`clientMutationId`を追加し、同じownerからの逐次または同時再送では元のcycle結果を返すようにした。
- `cycle`へnullableな`clientMutationId`列とownerとの複合unique indexを追加する`0004`を生成した。
- `createProgram`のexercise owner照会をD1のbind上限に合わせて99 IDずつへ分割し、100 unique IDの境界を確認した。
- integration adapterがD1の`meta.changes`を返すようにし、開始日はブラウザのlocal date getterで初期化した。
- 同一mutation IDの逐次再送、同時再送、100 unique ID、raw Responseの400、404、409をテストした。
- `pnpm db:generate`、fresh local D1 migration、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`PLAYWRIGHT_PORT=3001 pnpm test:e2e`、`pnpm exec drizzle-kit check`、`git diff --check`を実行した。

Round 4では次のMUSTを修正した。

- `createCycleDraft` loaderでもraw `Response`をunwrapし、TanStack client runtimeの400、404、ローダーエラーが画面の初回setupへ流れないようにした。
- `ExerciseEditor`に選択種目のIDを`key`として渡し、AからBへの差し替え時にAのlocal stateがBの編集フォームへ残らないようにした。
- `ensureOwnedExercises`内でIDをSet化してから99件ずつ照会し、重複IDを所有権判定で誤拒否しないtestを追加した。
- 同一ownerの同一`clientMutationId`は、payloadのハッシュ比較を追加せず初回結果を返す契約をこのGUIDEに明記した。

Round 4の変更後、`pnpm lint`、`pnpm typecheck`、`pnpm test`（9 files / 24 tests）、`pnpm build`、`PLAYWRIGHT_PORT=3001 pnpm test:e2e`（desktop / mobile 2 tests）、`pnpm exec drizzle-kit check`、`git diff --check`を実行し、成功した。

Round 5では、[D1のlimit](https://developers.cloudflare.com/d1/platform/limits/)にあるFreeの1 invocationあたり50 read query上限を越えないよう、入力上限を実測値に合わせた。

- `createProgramInputSchema`は1 programあたりのslotを全Day合計20件以下、1 slotあたりの上限を20件以下、全slotのexercise option指定を合計100件以下に制限した。
- `confirmCycleInputSchema`のselectionも20件以下に揃え、programとcycleで扱えるslot数を一致させた。
- `readProgram`は最大でprogram 1、Day一覧1、Dayごとのslot照会14、slotごとのoption照会20の36 read queryとなり、`makeCycleDraft`のexercise、program、active、latest、previousの最大5 queryを加えても41件に収まる。
- `createProgram`のowner照会はexercise最大100件を99件ずつ2 query、rule照会はslot最大20件のため、最大22 queryとなる。
- `createProgram`のbatchはprogram 1、Day 14、slot 20、option 100の最大135 statementsとなり、`confirmCycle`のbatchもactive更新を含めて最大42 statementsとなる。
- 20 slot、100 option、21 slot、100超過option、20および21 selectionの境界を入力testへ追加した。

schema migrationは変更していないため、Round 5ではfresh migrationを再実行していない。

Round 5の変更後、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`PLAYWRIGHT_PORT=3001 pnpm test:e2e`、`pnpm exec drizzle-kit check`、`git diff --check`を実行した。

すべて成功し、`pnpm test`は9 files / 25 tests、E2Eはdesktopとmobileの2 testsが通過した。

レビューのTODO checkboxは完了した。

## 9. 未実装

- M4のsession開始、セット記録、DayとWeek進行
- M5の過去実績比較、推薦計算、次サイクル自動提案
- M6のIndexedDB、outbox、オフライン同期
- program builderの複数Day、複数slotを編集する画面
- ruleを画面から作成するフォーム

M3の実装はmainへ反映済みであり、TODOをCompletedへ移した。

## 10. SHOULD追補監査

初回setup後に種目や別プログラムを追加できないと、登録内容を増やすたびに初期状態へ戻る必要がある。

そのため、サイクル設定画面へ既存formを開く導線を追加した。

同じ画面で、未設定行、重量の刻み違反、REP範囲外を該当行のエラーとして示し、種目選択とWeek 1入力へ`aria-invalid`と`aria-describedby`を付けた。

種目とプログラムの保存ボタンは保存中に無効化し、連打による重複登録を防ぐ。

URLの空の`programId`は指定なしとして扱い、初回setupの読み込みエラーにならないようにした。

`Promise.all`のrace testは、現在の同期`DatabaseSync` adapterでも両リクエストがbatch前のreadを終えてからunique制約へ到達する。

barrier専用adapterを足すとtest専用の複雑さが増えるため見送った。

同じ`clientMutationId`に異なるpayloadを送った場合は、既存契約どおり初回のcycle結果を返す。

payload hash列とmigrationを追加する変更はM3の実装範囲を広げるため見送った。

`readProgram`のN+1は、slot上限とoption上限のもとで`makeCycleDraft`全体が最大41 read queryに収まるため見送った。

追補後に次のコマンドを実行し、既存機能と追加導線の型、テスト、ビルドを確認した。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec drizzle-kit check
PLAYWRIGHT_PORT=3001 pnpm test:e2e
git diff --check
```

すべて成功し、unit testは9 files / 25 tests、E2Eはdesktopとmobileの2 testsが通過した。

schema migrationは変更していないため、追補ではlocal D1へのmigrationを再実行していない。

## 種目候補の読み込み

プログラムの読み込み時に日ごとに全種目枠を検索すると、日数が増えるたびに同じ配列を走査する。
そこで `src/server/cycle-functions.ts` では `Map.groupBy` を使い、種目枠は日別に、候補は種目枠別にまとめてから画面用のデータを組み立てる。

候補を絞り込む SQL には所有者の照合と表示順の指定を残した。
取得時に種目の ID と名前を画面と同じ項目名に揃え、分類用の種目枠 ID を除いて返す。
候補と種目一覧の型は `ExerciseSnapshot` を使う。
