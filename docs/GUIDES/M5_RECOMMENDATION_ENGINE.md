# M5 推薦エンジン

## 1. 目的

M5では、同じowner、種目、種目枠の比較可能な実績から、次回セッションと次サイクルWeek 1の目標を決定論的に提案する。

推薦重量、セット番号別REP、左右別REP、ウォームアップ、休憩秒数、理由コード、数値パラメータ、参照した過去set ID、前回実績を開始時snapshotへ保存し、画面では参照セット件数を表示する。

開始前のサイクル設定では提案値を編集でき、確定時にはowner認可と既存のZod validationを通った値だけを保存する。

## 2. 前提条件

- Node.js 24以上を使用する。
- pnpmを使用する。
- M2のBetter Authと`ownerMiddleware`が有効である。
- M3でexercise、program、cycle、slot、Week 1 targetが登録済みである。
- M4の`workout_session`、`session_exercise`、`set_log`が`0005`以降のmigrationで作成済みである。

## 3. 実装箇所

決定論的な推薦処理は[`src/domain/recommendation.ts`](../../src/domain/recommendation.ts)に置き、Cloudflare、React、D1へ直接依存させていない。

表形式ケースの確認は[`src/domain/recommendation.test.ts`](../../src/domain/recommendation.test.ts)に置いている。

開始時の履歴抽出とsnapshot生成は[`src/server/workout-functions.ts`](../../src/server/workout-functions.ts)に接続している。

次サイクルdraftへのWeek 1提案は[`src/server/cycle-functions.ts`](../../src/server/cycle-functions.ts)に接続している。

理由、前回実績、参照セット件数の表示は[`src/components/workout.tsx`](../../src/components/workout.tsx)と[`src/routes/index.tsx`](../../src/routes/index.tsx)に置いている。

## 4. 処理の流れ

`startWorkout`はactive cycle、対象Day、未完了状態、approved targetをowner境界付きで検証する。

対象Dayの選択に含まれるexercise IDとslot IDを集約し、完了または部分完了した同一ownerのwork set履歴を1回の履歴queryで取得する。

domain関数は通常work setだけを残し、同一exerciseかつ同一slotの直近セッションを選ぶ。

取消、skip、欠損、warmup、technique、進行除外ruleのsetは比較対象と失敗判定から除外する。

目標RPE以下のsetから重量、REP、低いRPEの順に最良setを選び、REP上限なら最小増分を刻みに丸めて増量する。

増量しない場合は直近セッションのセット番号ごとにREPを1増やし、範囲に収め、記録がない番号はREP下限にする。

通常setの過半数がREP下限未達となるセッションが2回連続した場合は、直近成功セッションの成功重量へ戻す。

左右種目では左右の少ないREPを進行判定に使い、表示と保存では左右の目標REPを分ける。

推薦結果は`session_exercise.recommendationSnapshot`へ保存し、setの処方値は`set_log`へJSON関数によるbulk INSERTで保存する。

snapshotの`usedSetIds`は画面でIDを列挙せず、理由と前回実績の近くに参照セット件数として表示する。

Week 1では開始前に承認されたtargetを処方値として使い、履歴から計算した提案理由と前回実績はsnapshotへ残す。

ただし、external、barbell-total、unilateralでWeek 1の承認重量が0kgの場合、履歴から正の重量を提案できれば、その重量とREPを使う。自重、加重自重、補助の0kgは承認値を維持する。

週を問わず、上記3種の目標重量が0kgで、直近の比較可能なセットがすべて目標RPE超過またはRPE未記録の場合は、前回の最初の比較可能なセットの重量とREPを刻みとREP範囲に合わせて使う。

Week 2以降では直近履歴から計算した推薦値を処方値として使う。

## 5. ウォームアップの採用規則

ウォームアップ設定の永続形式が仕様にないため、新しいDSLや設定UIは追加していない。

既存のexercise snapshot、slot snapshot、当日の作業重量だけを入力にして、主要種目は作業重量の40%、60%、80%を5、3、1REPで提示する。

後続種目は作業重量の60%を5REPで1段階だけ提示する。

各段階の重量は種目の最小増分へ最近傍丸めし、0重量と重複段階は捨て、作業重量を超える段階は作業重量へ制限する。

作業重量が0以下の場合や有効な刻みがない場合はウォームアップを作らない。

ウォームアップはRPEなしで完了でき、通常work setの進行判定には使わない。

設定DSLを追加する案はユーザー定義の柔軟性を増やせるが、保存形式と編集UIを同時に設計する必要があるためM5では採用しない。

固定の単一準備setだけを提示する案は主要種目の複数段階という要件を満たさないため採用しない。

## 6. 次サイクルと開始前編集

次サイクルdraftは前サイクルの同一slot、同一exerciseの終盤work setを使い、Week 1 targetの初期提案を作る。

比較可能な実績がない場合は前サイクルWeek 1 targetを継承する。

前回選択が新しいprogramのslot optionにない場合はexerciseを継承せず、推薦も自動適用しない。

画面の重量、REP、目標RPE入力は提案値を直接編集でき、確定時に`confirmCycle`がownerと範囲、刻み、承認値を検証する。

## 7. 実行した検証

次のコマンドを実行した。

```sh
pnpm lint
pnpm typecheck
pnpm test
PLAYWRIGHT_PORT=3001 pnpm test:e2e
pnpm build
git diff --check
```

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、57 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileの4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 8. Round 1レビュー

Round 1では、左右別REPの入力省略時既定値、左右履歴の比較条件、痛みで部分完了したセッションの除外、旧session snapshotのrule fallback、1000kg重量上限を修正した。

`recordSet`は推薦snapshotのセット番号別`leftReps`と`rightReps`を入力省略時の既定値へ使い、ウォームアップは従来の処方REPへ戻す。

unilateral履歴は左右REPが両方数値のsetだけを比較し、`actualRep`へフォールバックしない。

痛みで部分完了したsessionは同一sessionの完了済みsetを含めて除外し、履歴queryからdomainへ停止情報を渡す。

旧sessionの`slotSnapshot`にruleがない場合は、同じcycleとslotの`cycle_slot_selection.snapshot`から`excludeFromProgression`を補う。

推薦重量は1000kgを上限とし、上限REPで増量できない場合は`weight-limit-reached`を保存して重量を維持する。

Round 1の回帰テストを追加した状態で、`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、57 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileの4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 9. Round 2レビュー

未承認の`cycle_target`は開始と次サイクル継承のJOIN条件を`approved = 1`に限定し、承認済みtargetがない場合は開始前検証で止めるようにした。

候補Weekのサブクエリにも同じ条件を置き、未承認の高いWeekを承認済みの候補として採用しないようにした。

直近2セッションが通常setの過半数でREP下限未達となり、直近成功重量がない場合は、最良setがREP上限でも増量せず専用reasonを保存するようにした。

痛みで部分完了したセッションと全skipセッションは、set行を履歴queryへ残したままdomainでterminal境界として扱い、前後の失敗を連続2回に数えないようにした。

terminal境界を別テーブルで管理する案は既存schemaを増やすため採用せず、既存のsession status、set status、痛み停止情報だけを使った。

旧データで`endedAt`がnullの場合は`startedAt`を次の時刻候補にし、`completedAt`は最後のfallbackとしてsession順を決めるようにした。

次サイクル画面の種目選択は、元の種目から別種目へ移ったときに初期値へ戻し、別種目から元の種目へ戻ったときに元の推薦targetを復元するようにした。

このA-B-A復元は画面状態をサーバーへ保存する案ではなく、既存snapshotと画面状態から決める純粋関数で実装した。

ウォームアップ完了ボタンは種目名、枠名、段階、重量、REPをaccessible nameへ含めて複数種目のボタンを区別できるようにした。

Round 2の回帰テストで、未承認target、成功重量なしの連続失敗、除外sessionによる連続性中断、legacy時刻、A-B-A復元を確認した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、64 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 10. Round 3レビュー

`no-rpe-qualified-set`は目標RPE判定に見た直近セッションの全set IDを保存するようにした。

`decrease-after-two-failed-sessions`は直近失敗、ひとつ前の失敗、直近成功の各判定に使った全set IDを保存するようにした。

`increase-blocked-after-failures`は直近二つの失敗判定に使った全set IDを保存するようにした。

`weight-limit-reached`は最良setだけでなく、直近セッションのREP生成と上限判定に使った全set IDを保存するようにした。

set IDは既存のセッション順とset順を保ったまま`Set`で重複を除去し、同じ入力から同じ順序になるようにした。

旧M4の推薦snapshotは必須の重量、REP、目標RPEとM5で追加された項目を分けた型で読み、実行時validatorや新しい移行処理は追加していない。

reasonごとの`usedSetIds`回帰テストで、全判定setの保存と重複除去を確認した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、64 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 11. Round 4レビュー

`confirmCycle`はownerに属する`in-progress`または`paused`のworkout sessionがある場合に409で拒否する。

cycle確定batch内のactive cycle更新にも同じactive session不在条件を置き、事前検査後にworkoutが開始される競合をrollbackする。

旧migrationのテストDBで`workout_session`がない場合は既存のcycle確定を壊さないように条件付きguardを省略し、M4以降のDBではguardを有効にする。

`startWorkout`のworkout session INSERTをcycleのowner、active status、読み取り時と一致するcurrentWeekを確認する条件付きINSERTへ変更した。

条件付きINSERTが0行になった場合は後続の外部キー付きsession行INSERTを失敗させ、D1 batch全体をrollbackして409へ変換する。

start側のcycle変更競合とconfirm側のworkout開始競合をintegration testへ追加し、cycle状態とsession行のrollback境界を確認した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、66 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 12. Round 5レビュー

workout履歴とcycle draft履歴のSQLからcancelled sessionとcancelled setを除外し、domainでもcancelled sessionをgroup化しないようにした。

有効なAの後に一部記録したBを取消した場合に、workout開始と次cycle draftがAの実績だけを使うintegration testとdomain testを追加した。

推薦snapshotの`usedSetIds`は保存契約を維持し、画面ではIDを列挙せず参照セット件数を理由と前回実績の近くに表示するようにした。

warmup完了ボタンのaccessible nameに種目名、枠名、段階、重量、REPを含め、E2E locatorを新しい名前へ更新した。

work set以外の完了ではworkout sessionのREST deadlineを更新せず、別種目のwork REST中にwarmupを完了する回帰testを追加した。

重量モード別の増減方向は未定義で、現行は共通刻み規則を使い、bodyweightから推薦値を変更するロジックは実装していない。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、70 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 13. 未実装

新しいウォームアップDSLとウォームアップ設定UIは実装していない。

体重、睡眠、疲労による推薦値の自動変更は実装していない。

M6のIndexedDB、outbox、同期競合、leaseは実装していない。

M7の履歴一覧、完了後編集、分析グラフは実装していない。

強度テクニック固有の入力とスーパーセット進行は実装していない。

snapshot JSONの自動回復と履歴queryの上限最適化は今回の競合修正では実装していない。

## 推薦の分岐と回数の計算

初回の推薦では、各セットに同じ回数を提案する。
一方、重量を据え置く場合は、前回の実績をセットごとに読み取る。
どちらの場合も、片側種目では左右の回数を別々に更新できる必要がある。

そこで `src/domain/recommendation.ts` の `uniformReps` で左右の配列を個別に作り、実績がある場合は `repsForSession` で該当セットの回数を更新する。
推薦する重量が決まった時点でウォームアップを計算するため、履歴を採用した場合に初期重量のウォームアップを作る処理を省ける。
推薦理由と参照セットは各分岐に残した。

Node.js 24 の `assert.deepStrictEqual` で、変更前と変更後の `recommendSet` の戻り値を照合した。
重量、種目の方式、セット数、初期回数、履歴、RPE を変えた672通りで、7種類の推薦理由すべてを通り、結果は一致した。
片側種目の初回に指定回数を保つテストも追加した。

## 開始前のメニューと保存する推薦の照合

オフラインで表示したメニューを後から送信するとき、対象の履歴が変わっていれば古いメニューのまま開始してはいけない。
そこで、開始前と保存時に `src/server/workout-source.ts` の `loadWorkoutSource` を使って承認済み目標と履歴を読み取り、同じ入力から変更検出用のハッシュを計算する。
ハッシュを受け取らない開始処理では、照合用の履歴一覧を作らずに済む。

推薦重量、回数、目標 RPE、休憩時間は同じ関数で決める。
一方、旧形式のウォームアップ ID の処理はセッションを保存する側に残した。
承認済み目標がない場合は、開始メニューの取得では空の結果を返し、開始要求には HTTP 400 を返す。

Node.js 24 と Vitest を使い、テスト用の履歴を含む初週と2週目のハッシュを変更前のコードと照合した。
どちらも一致した。
`src/server/workout-functions.integration.test.ts` では、両方の週について開始メニューと保存後のセットを比較する。
