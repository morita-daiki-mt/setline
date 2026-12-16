# M5 推薦エンジン TODO

## 目的

過去の比較可能な実績から、次回セッションと次サイクルWeek 1の重量、REP、ウォームアップを決定論的に提案する。

推薦の根拠と前回実績をsnapshotへ保存し、開始前にユーザーが修正できる状態にする。

## 今回の範囲

- 同一owner、種目、種目枠の比較可能な通常ワークセット抽出
- 目標RPE内の前回最良セット選択
- REP上限到達時の重量増量と重量刻み丸め
- 重量維持時のセット番号別REP増量
- 2セッション連続の通常セット過半数REP下限未達による直近成功重量への減量
- 左右種目の少ない側による判定と左右別表示
- snapshotだけを使った主要種目と後続種目のウォームアップ生成
- 前サイクル終盤の実績を使った次サイクルWeek 1提案
- 推薦reason code、数値params、利用set ID、前回実績の保存と参照セット件数表示
- 開始前の推薦値編集、owner認可、Zod validationの維持
- domain unit test、既存integration、E2Eへの必要な確認

## 実施項目

- [x] 推薦とウォームアップの純粋関数を追加する
- [x] 比較対象の除外条件と左右REPを実装する
- [x] `startWorkout`へ履歴抽出、推薦snapshot、ウォームアップset生成を接続する
- [x] 次サイクルdraftへWeek 1提案を接続する
- [x] 推薦理由と前回実績をセッション画面と開始前画面へ表示する
- [x] 種目変更時に自動提案を適用しない開始前編集を追加する
- [x] 表形式ケースをdomain unit testで確認する
- [x] lint、typecheck、unit test、integration、build、E2Eを実行する
- [x] GUIDEを作成し、READMEとTODOからリンクする
- [x] Round 1〜5のレビューと修正および最終検証を完了する

## 完了条件

- 同じ入力から同じ推薦が再現される
- 比較対象外のsetが推薦と進行判定へ入らない
- 推薦値を開始前に修正して承認できる
- 推薦理由、数値params、利用した過去set ID、前回実績をsnapshotから確認し、参照セット件数を画面で確認できる

## 今回作らないもの

- 新しいウォームアップDSLや設定UI
- コンディション値による自動目標変更
- M6のIndexedDB、outbox、端末間同期、lease
- M7の履歴一覧、完了後編集、分析グラフ
- 教材固有の規則や固定された種目データ

## 実装記録

実装と検証が完了した項目だけを更新する。

実装ガイドは[`M5 推薦エンジン`](../GUIDES/M5_RECOMMENDATION_ENGINE.md)に記録する。

## レビュー記録

Round 1では、左右別REPの既定値、unilateral履歴の比較条件、痛みで部分完了したsessionの除外、旧session snapshotのrule fallback、1000kg重量上限を確認した。

`recordSet`の回帰テストで、推薦snapshotの左右別REPを入力省略時に保存できることを確認した。

domain unit testで、左右REP両方必須、痛みsession除外、重量上限reasonを確認した。

workoutと次cycleのintegration testで、痛みsessionと旧snapshot rule fallbackを確認した。

`pnpm lint`、`pnpm typecheck`、`pnpm test`、`PLAYWRIGHT_PORT=3001 pnpm test:e2e`、`pnpm build`、`git diff --check`はすべて成功した。

Round 2では、未承認targetの開始・継承除外、成功重量がない連続失敗時の増量停止、痛みpartialと全skipによる失敗連続性の中断を確認した。

legacy sessionの時刻fallback、cycle draftのA-B-A推薦復元、warmup完了ボタンのaccessible nameを追加修正した。

未承認target、成功重量なしの連続失敗、除外session境界、legacy時刻、A-B-A復元の回帰テストを追加した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、64 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

Round 3では、no-RPE、減量、失敗後増量停止、重量上限の各reasonで判定に使った全set IDを`usedSetIds`へ保存し、順序を固定して重複を除去した。

旧M4推薦snapshotを必須項目と任意のM5項目に分けた型で読み、過大な型castを縮小した。

各reason分岐の`usedSetIds`と重複除去をdomain unit testで確認した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、64 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

Round 4では、active sessionを持つownerのcycle確定を拒否し、事前検査後のworkout開始競合もcycle更新SQL内の条件でrollbackするようにした。

`startWorkout`のsession INSERTにactive cycleと読み取り時のcurrentWeek一致条件を追加し、0行時の後続外部キー失敗を409の競合エラーへ変換した。

start側のcycle変更競合とconfirm側のworkout開始競合のintegration testを追加した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、66 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

Round 5では、cancelled sessionをworkout履歴とcycle draft履歴から除外し、domainでもcancelled sessionをgroup化しないようにした。

有効なAの後に一部記録したBを取消した場合にAだけを推薦するworkout開始、cycle draft、domainの回帰testを追加した。

`usedSetIds`はsnapshotへ保存し、画面ではIDを列挙せず理由と前回実績の近くに参照セット件数を表示するようにした。

warmup完了ボタンのaccessible nameへ種目名、枠名、段階、重量、REPを含め、E2E locatorを更新した。

work set以外の完了ではworkout sessionのREST deadlineを維持し、別種目のwork REST中にwarmupを完了する回帰testを追加した。

重量モード別の増減方向は未定義で、現行は共通刻み規則を使うことをGUIDEの未実装欄へ記録した。

`pnpm lint`は61 filesを検査して成功した。

`pnpm typecheck`は成功した。

`pnpm test`は13 files、70 testsが成功した。

`PLAYWRIGHT_PORT=3001 pnpm test:e2e`はdesktopとmobileを含む4 testsが成功した。

`pnpm build`はclientとSSR bundleの生成に成功した。

`git diff --check`は空白エラーなしで成功した。

## 現在の阻害事項

なし。

## 推薦結果の組み立て

- [x] 回数とウォームアップの重複計算を省き、推薦理由、参照セット、左右の回数が保たれることを確認する。

推薦の判定条件は変更しない。
[実装記録](../GUIDES/M5_RECOMMENDATION_ENGINE.md)

## 開始時の推薦の共有

- [x] オフライン用メニューとセッション開始時で承認済み目標、履歴、週別の推薦を共有する。
- [x] 推薦結果と各セットの目標を突き合わせ、旧形式のウォームアップ ID も扱えることを確認する。

承認済み目標がない場合の応答と、履歴の変更を検出する処理を維持する。

- [x] 初週の0kg目標で前回実績を反映し、目標RPE超過時と承認済みの正の重量を含めて開始時の推奨値を検証した。
