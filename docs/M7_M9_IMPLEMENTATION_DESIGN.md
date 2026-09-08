# M7からM9の実装設計

## 対象と読み方

M6は完了済みとして、AstraとジュニアエンジニアがM7から実装するための設計とする。
2026-09-08に確認した作業ツリーを基準にしている。
ここに記す追加ファイル、関数、列は実装予定であり、実装済みを意味しない。
仕様の目的は[PRODUCT](PRODUCT.md)、画面の基準は[UI](UI.md)、共通構成は[TECHNICAL](TECHNICAL.md)を参照する。
本書はそれらの未定義部分について採用する具体案を定める。

実装順はM7-1からM7-5、M8-1からM8-4、M9-1からM9-4とする。
M8-1の入力形式調査とM9-1の監査は先行できる。
M8の本番取込にはM9-3のバックアップと復元確認を先に通す。
各タスクでテストまで終えてから次へ進み、マイルストーン単位の巨大な変更にまとめない。

## 既存実装の再利用先

| 対象 | 読むファイル | 再利用する責務 |
| --- | --- | --- |
| 認証と認可 | `src/server/authorization.ts`、`request-session.server.ts` | Server Functionのownerを認証から確定する |
| セッション詳細 | `src/server/workout-functions.ts` | `loadWorkout`、取消と復元、サイクル進行計算 |
| 入力規則 | `src/server/workout-input.ts`、`cycle-input.ts` | RPE、REP、重量変換、メモの上限 |
| 推薦 | `src/domain/recommendation.ts`、`src/server/cycle-functions.ts` | 履歴から開始時に算出しsnapshotへ保存する |
| オフライン開始 | `src/server/offline-functions.ts` | bootstrap、開始template、sync、revision |
| 端末保存 | `src/offline/indexed-db.ts`、`sync.ts` | owner境界、snapshotとoutboxのtransaction |
| 画面 | `src/components/app-shell.tsx`、`src/routes/index.tsx` | ナビゲーション、loader、入力とエラー表示 |
| DBテスト | `src/server/d1-test.ts`、`workout-functions.integration.test.ts` | 実migrationを適用したSQLiteとD1 adapter |
| ブラウザテスト | `e2e/support/auth.ts`、`e2e/pwa.spec.ts` | 架空データ、認証、previewでのPWA確認 |
| 運用境界 | `src/server/security.ts`、`monitoring.ts`、`.github/workflows/ci.yml` | ヘッダー、PII除去、CI |

既存の `getWorkoutDashboard` は今日の画面用である。
分析用の大量のsetをこの応答へ追加せず、M7の取得関数で必要な期間だけ読む。
汎用repository、別APIサーバー、状態管理ライブラリは追加しない。

## 共通の保存契約

- DBの重量は整数gram、画面と入力はkgとする。
- DBの時刻は既存どおりUTCのepoch millisecondsとする。
- カレンダー日付は `YYYY-MM-DD`、表示と期間境界はAsia/Tokyoとする。
- IDは既存行の形式を維持する。
  既存テストの非UUID IDもあるため、既存IDを参照する入力へ新しくUUID制約を掛けない。
- ownerIdをクライアントから受け取らない。
  子のsetだけを更新するときもsessionまでJOINしてownerを検証する。
- 参照対象なしと他ownerの対象は同じ404にする。
- 更新にはexpectedRevisionを必須とし、SQLのWHEREにもownerとrevisionを置く。
- 入力不正は400、revisionまたは状態競合は409、再認証が必要なら401または403として扱う。
- エラー表示にSQL、認証情報、入力payloadを含めない。
- 完了済みの処方snapshotを、現在のマスターや新しい推薦値で上書きしない。

## M7-1 履歴一覧と詳細

### 変更箇所と入出力

`src/server/history-input.ts` と `history-functions.ts` を追加する。
画面は `src/routes/history.tsx` を親のOutlet、`history.index.tsx` を一覧、`history.$sessionId.tsx` を詳細として追加する。
route treeは `pnpm generate-routes` で生成する。
`app-shell.tsx` の履歴リンクを実際のrouteへ接続する。
認証は各routeで既存の認証取得を使い、全取得関数にもownerMiddlewareを付ける。

`getHistory` の入力を次に固定する。

| フィールド | 型と制約 | 既定値 |
| --- | --- | --- |
| from、to | 実在する日付、from <= to | 未指定 |
| cycleId、exerciseId | 空でない文字列 | 未指定 |
| includeCancelled | boolean | false |
| cursor | `{ startedAt: integer, id: string }` | null |
| limit | 1〜50の整数 | 20 |

日付条件は開始時刻に対して、fromのJST 00:00以上、toの翌日JST 00:00未満とする。
全履歴を取得してJavaScriptで絞り込まない。
種目条件はsession_exerciseのEXISTSで判定し、JOINによるsessionの重複を避ける。
通常対象はcompletedとpartially-completedで、取消表示を選んだときだけcancelledを加える。

一覧順は `startedAt DESC, id DESC` とする。
cursorがある場合は `startedAt < cursor.startedAt OR (startedAt = cursor.startedAt AND id < cursor.id)` をowner条件とANDで結ぶ。
limit + 1件を取得して続きの有無を判定し、表示した最後の行からnextCursorを返す。
カーソルは認可証明ではないので、値を改変されてもowner条件を省略しない。

応答は `{ items, nextCursor }` とする。
itemにはid、revision、startedAt、endedAt、status、cycleId、week、Day名、実施set数、skip数、体重、メモ抜粋を含める。
set数は集計サブクエリで取得し、各行ごとの追加queryを作らない。
メモ抜粋は最大100文字とし、全文は詳細だけで返す。

`getHistoryDetail({ sessionId })` は `loadWorkout` のowner付き取得を使い、readiness、review、tombstoneを追加して返す。
過去の種目名と処方はsession_exerciseのsnapshotを表示する。
所要時間はendedAtがある場合だけ `max(0, endedAt - startedAt)` とし、一時中断を除いた時間と誤表記しない。

### 実装手順

1. 入力schemaと一覧のowner付きqueryを作る。
2. 詳細取得を作り、取得テストを通す。
3. 一覧のカードとPC用表を同じitemsから描画する。
4. 日付、サイクル、種目、取消表示をURL searchへ保存する。
5. フィルター変更時はcursorと取得済みitemsをリセットする。
6. 「さらに表示」で次ページを追加する。
7. 空表示、取得失敗と再試行、読込中、詳細404を実装する。

初期M7の履歴取得と編集には通信を必要とする。
オフラインではその旨と「今日へ戻る」を表示し、M6の記録操作を妨げない。
未同期件数は共通shellに残し、サーバー履歴に未同期実績がまだないことを明記する。

### 受入テスト

| 入力や操作 | 期待結果 |
| --- | --- |
| 同じstartedAtのsessionを23件、limit 20で取得 | 20件と3件に分かれ、重複と欠落がない |
| 他ownerのsessionIdとcycleIdを指定 | 詳細404、一覧へ他owner行が混ざらない |
| JST 00:00直前と直後の記録 | 指定日の境界どおりに分かれる |
| 取消表示の切替 | 通常は除外、切替後は取消状態付きで見える |
| 種目名を後から変更 | 詳細の過去snapshot名は変わらない |
| 履歴0件 | エラーにせず空の説明を表示する |

## M7-2 完了後編集と推薦の整合性

### 編集できる値

`updateHistory` をPOSTで追加する。
初期対象はcompletedとpartially-completedの実績で、取消済みは復元してから編集する。
開始済みsessionの記録操作には既存のworkout処理を使う。

入力は `{ sessionId, expectedRevision, sets, readiness, review }` とし、setsは変更したsetのみを渡す。
各setはsetId、status、weightKg、rep、leftRep、rightRep、rpe、skipReason、skipNoteを持つ。
statusはcompleted、skipped、missingを許可する。
missingは移行由来の既存missing行を保持する場合だけ許可し、新しい欠損行や所定外setを作らない。
setsのID重複を拒否し、最大件数は対象sessionに存在するset数までとする。
readinessとreviewの未指定は変更なし、明示nullは値の消去として区別する。

重量0は実値、nullは欠損として区別する。
completedのworkは既存の重量、REP、左右、RPE規則を適用する。
warmupはRPEをnullにする。
skippedへ変更したときは実績値とRPEをnullへ戻し、理由を必須にする。
実績REPは目標範囲外でも0〜100の範囲で記録できる。
処方値の範囲と実績の入力範囲を混同しない。
種目、slot、set順序、推薦snapshot、startedAt、endedAt、cycle、Week、Dayはこの編集では変更しない。

### 更新のtransaction

1. owner付きでsession、対象set、snapshotを取得し、入力と状態を検証する。
2. 一回のD1 batchでsessionをexpectedRevision条件付き更新し、revisionを1増やしてoperationIdを設定する。
3. set、readiness、review更新は、そのoperationIdを持つownerのsessionが存在する条件付きで行う。
4. session_exercise.statusを既存の状態集計規則から再計算する。
5. 先頭更新が0件なら409を返す。
   後続更新も0件となり、競合時に子だけが変わらないことをテストする。
6. 完了後の詳細を返し、一覧と進捗のloaderを再取得する。

応答を受け取れないまま再送した場合、旧expectedRevisionは409となる。
この場合は入力を保持して詳細を再取得し、保存内容との比較を表示する。
再送のために自動でrevisionだけを最新版へ差し替えない。

### 未開始推薦の更新

現状の推薦は開始時とcycle draft作成時に履歴から計算される。
新しい推薦キャッシュは設けず、編集後の次回取得で再計算する。
承認済みWeek 1 targetと、開始済みsessionの推薦snapshotは保持する。

ただしM6の端末には、編集前の履歴から作った未開始templateが残り得る。
M7-2で開始templateとsyncの契約へ `sourceFingerprint` を追加する。
これはowner付きで取得したcycle、Week、Day、承認target、選択snapshot、推薦対象履歴の値を、固定順序で直列化してSHA-256にした値とする。
ランダムなsession ID、生成時刻、端末IDはhashへ含めない。
オンライン表示時とsyncでの開始時は同じ生成処理を呼ぶ。

開始mutationにはcycleId、week、dayId、sourceFingerprintを含める。
サーバーの現行入力と一致しない場合は、その開始mutationと依存する後続操作を競合として保持する。
端末に表示していた処方を、同期時の新しい推薦で黙って置き換えない。
この確認とsession作成の間に履歴更新が入る競合も防ぐため、参照したsession revisionとcycle/target条件を開始batchの条件付きINSERTで再確認する。
条件不一致では全batchをrollbackする既存の開始競合処理を使う。

旧templateにfingerprintがない場合は、未開始ならオンラインで再取得する。
既存outboxに旧形式の開始がある場合は破棄せず、旧形式用の互換処理または競合保持を通す。
この互換方針をM6のsyncテストへ追加してから公開する。

### 編集画面と取消

詳細内に編集モードを設け、保存、取消、フィールド別エラーを用意する。
保存中は二重送信を無効にし、409でも入力を残す。
「変更は未開始の推薦に反映されます」と表示する。
session取消と復元は既存の `updateWorkoutForOwner` に集約し、履歴専用の進行計算を作らない。
履歴から呼ぶ場合もM6の同期契約を通し、直近session専用のキャッシュに依存していないか確認する。

### 受入テスト

- session Aの20kg × 5を20kg × 8へ編集すると、次の未開始推薦が更新される。
- 既に開始したsession Bの処方、推薦理由、参照set IDは変わらない。
- 二画面が同じrevisionを編集すると一方だけ成功し、もう一方は409で入力が残る。
- 別sessionまたは別ownerのset IDを混ぜた更新は全件拒否する。
- warmup、左右REP、skippedからcompleted、missingからcompletedを保存できる。
- 古いtemplateでオフライン開始後に同期すると、記録を消さず競合へ保持する。
- fingerprint確認後に参照履歴を変更する競合を注入し、開始batchがrollbackする。
- 履歴取消と復元後のDay/WeekがM4の既存テストと一致する。

## M7-3 分析値の純粋関数

`src/domain/analytics.ts` と `analytics.test.ts` を追加する。
ReactやDBをimportせず、正規化済みset列を受け取ってグラフ点と表の値を返す。
各点に元のsessionIdとsetIdを残し、詳細へ移動できるようにする。

### 採用する算出規則

| 表示 | 算出規則 |
| --- | --- |
| 重量とREP | 各sessionの通常work実績を表示し、代表点は重量、REP、低いRPE、set順、IDの順で決める |
| e1RM | 本アプリの参考指標として `weightKg * (1 + rep / 30)` を採用し、1REPだけは実重量を返す。対象REPは1〜10 |
| REP PR | 同じexercise、重量モード、重量で、それ以前の最大REPを厳密に超えたset。初回は基準記録として区別する |
| 同RPE比較 | 同じexercise、重量モード、RPEの実績を重量とREPの組で表示。RPE 8と9を同じ群にしない |
| サイクルoverlay | 横軸はWeekとDay順、系列はcycle。同じexerciseとslotを比較し、欠損点を線で補間しない |
| 体重 | session_readinessの非null値を開始時刻順に表示。同日複数値も保持する |

e1RMは生理学的な保証値として扱わず、UIへ式と対象範囲を表示する。
初期対象はexternalとbarbell-totalとする。
unilateralは左右の重量を合算せず、REP PRと代表REPには少ない側を使い、表は左右とも表示する。
bodyweight、bodyweight-added、assistance、unilateralのe1RMはnullとし、「対象外」と表示する。
補助重量を通常重量と混ぜた「重いほど良い」という順位は作らない。
これらの重量モードの実績推移と同RPE比較は表示する。

通常分析の対象は完了または部分完了sessionのcompleted work setとする。
取消、skipped、missing、warmup、techniqueは除外する。
痛みで部分完了したsessionの実施setは事実として表示し、痛みの注記を付ける。
推薦の失敗判定と分析の表示条件を同じ関数へ押し込まない。
RPE欠損は同RPE比較からだけ除外し、重量とREPの推移には残す。
PR判定は画面の表示期間以前も含む履歴から行い、期間の先頭を毎回PR扱いしない。

### 数値のテスト表

| 架空入力 | 期待結果 |
| --- | --- |
| external 60kg、5REP | e1RM 70kg |
| external 60kg、1REP | e1RM 60kg |
| external 60kg、11REP | e1RM null、実績推移には表示 |
| unilateral 20kg、左8右6 | 比較REP 6、左右表示8/6、e1RM null |
| 同重量で6、6、7REPの順 | 基準記録、PRなし、PRあり |
| 同種目でもassistanceとexternal | 別系列 |
| 体重null、0、70.5kg | nullは除外、0と70.5は記録値として保持 |
| 取消sessionの最大重量 | PRと通常グラフへ混ざらない |

## M7-4 進捗画面

`src/server/analytics-functions.ts`、`src/routes/progress.tsx` を追加する。
`getAnalytics` はexerciseId、from、to、cycleIdsを受け取り、owner付きで期間内setと必要な過去PR基準を取得する。
期間の既定値は直近90日、最大366日、overlayは最大3cycleとする。
大きすぎる入力は400にし、UIにも期間の制限を表示する。
set取得は最大10,001件で打ち切り、10,000件超なら期間を狭める応答にする。
黙って切り捨てた点でグラフを描かない。
過去PR基準はDBで重量ごとに集計し、全過去setをクライアントへ送らない。

応答は選択肢、各グラフの点、同じ値の詳細表、適用した計算規則を持つ。
種目の重量形式が過去に変わっている場合、snapshotの形式ごとに分ける。
グラフは既存技術設計で採用済みのRechartsを使用する。
追加時に公式資料でReactとビルドの互換性を確認し、lockfileへ固定する。
グラフを進捗routeで読み込み、今日の初期表示へ不要な描画コードを混ぜない。

モバイルは一列、PCは比較グリッドにする。
グラフ直下に選択点の日時、重量、REP、RPE、元sessionへのリンクを表示する。
表からも同じ点を選択でき、hoverだけで値を開示しない。
空データ、1点だけ、欠損、期間過大、通信失敗を別々に表示する。
体重グラフは種目未選択でも表示できるよう、種目データと取得を分けるかexerciseIdを任意にする。

受入条件は320px、390px、1280pxで主要操作が欠けず、全グラフ値を表でも確認できることとする。
E2Eでは架空の同重量REP更新と体重値を用意し、表の期待値と履歴編集後の再取得を検証する。

## M7-5 統合検証と記録

履歴取得、編集、分析をM6の記録フローと一緒に実行する。
特に別端末で履歴編集した後のオフライン開始と、進行中sessionのsnapshot保持を確認する。
M7のTODOへ実測結果を記録し、完了時に `docs/GUIDES/M7_HISTORY_AND_ANALYTICS.md` を作成する。
実装していない機能や未実施の実機確認を完了扱いしない。

## M8-1 XLSXの対応表を確定する

実XLSXのsheet名、セル位置、数式、日付形式はこの設計時点で提供されていない。
これらを推測で実装することはできないため、parserの入出力を先に作り、実セル対応は許可されたローカル資料を確認して確定する。
実XLSXの内容をGit管理文書や外部のログへ転記しない。

実装者はGit管理外の対応表へ、sheet、範囲、意味、値型、単位、欠損表現、対応する種目/slot、数式セルの扱いを記録する。
同じsheetの全対象領域を網羅し、各領域を「取込」「空欄」「対象外と理由」のいずれかに分類する。
個人データなしの架空fixture生成コードだけをリポジトリへ置く。
実対応表が確定するまで、M8-4の本番取込を開始しない。

### 追加する構成

- `scripts/import-xlsx.ts`：CLI引数、ファイル読込、hash、実行結果と終了コード。
- `src/import/xlsx-parser.ts`：workbookを正規化モデルへ変換。
- `src/import/import-model.ts`：Zod schemaとwarning code。
- `src/import/import-writer.ts`：正規化モデルからDB登録計画を作る。
- `src/import/import.test.ts`：架空workbookとローカルDBのテスト。

XLSXのZIP/XMLや数式エンジンは自作しない。
実ファイルが必要とする日付、結合セル、数式の保存済み値を読めるライブラリを公式資料と架空fixtureで検証し、採用結果とversionをGUIDEへ記録する。
未インストールのライブラリ名やセル仕様を、検証せず確定済みとして扱わない。
CLIのTypeScript実行方法はローカルNodeの機能を確認し、必要なら既存ビルドで変換する。
`tsconfig.json` の検査対象へscriptsとimportコードを加える。

## M8-2 正規化とdry-run

### 中間モデル

最上位を `{ schemaVersion: 1, sourceHash, sessions, warnings, counts }` とする。
sessionにはsourceKey、sourceLocation、cycle参照、Week、Day、日付、readiness、exercises、reviewを持たせる。
setにはsourceKey、kind、orderIndex、status、重量gram、REP、左右REP、RPE、skip情報、provenanceを持たせる。
sourceKeyはsheet内の論理記録位置から作り、同一ファイルの再parseで変えない。
個人の生セル値はエラー文字列へ埋め込まない。

| 元値 | 変換 |
| --- | --- |
| 空セル | null。0へ置換しない |
| 数値0 | 0として保持 |
| kgの小数 | 上限と有限性を確認してgramへ丸め、精度変更はwarning |
| 左右種目の単一REP | 両側へ同値を保存し `legacy_assumed_equal` を付ける |
| 数式セル | 保存済み結果があれば検証して使用。なければ欠損とwarning、式を実行しない |
| Excel日付 | workbookの日付方式をライブラリから取得。存在しない日付を拒否 |
| 日付のみ | 日付精度をprovenanceへ保存。便宜上のJST 00:00をstartedAtに使い、endedAtはnull |
| 不明な種目、Week、Day | 致命的errorとしてapplyを拒否 |
| 不正なRPEやREP | 生値を公開せず位置とcodeを報告し、その値はmissingとして保持 |

日付のみの取込で所要時間0分を実測値のように表示しない。
データ欠損を所定内容のスキップと同一視しない。
強度テクニックは通常workに変換せず、technique_logへ独立保存する。
その保存先は現在のschemaにないため、M8で追加する。

### CLIの契約

既存TECHNICALの `--file`、`--user`、`--dry-run`、`--apply` を維持する。
`--user` のGitHub loginはDBのGitHub accountと照合し、既存の唯一のownerへ解決できない場合は停止する。
ユーザーを自動作成しない。
DB対象は既定local、remoteは明示引数でのみ選択する。
dry-runとapplyの同時指定、未知の引数、対応外拡張子、過大ファイルは拒否する。
入力上限は20MiBとし、超過時は対応表を確認して分割方式を決める。

dry-runはDBへ1行も書き込まない。
標準出力はsourceHash、schemaVersion、session/set件数、sheet別とWeek別件数、warning code別件数、error件数だけのJSONとする。
詳細な位置付きレポートが必要ならGit管理外へ保存する明示オプションで出す。
ログとCI artifactへ生データを出さない。
終了コードは成功0、入力/変換不正2、DB/通信失敗3とする。
warningが残るapplyはwarning codeごとの明示承認を要求し、件数だけで一括無視しない。

## M8-3 冪等登録と欠損の保存

### migration

`import_run` にid、ownerId、sourceHash、schemaVersion、status、counts、warningSummary、createdAt、completedAtを追加する。
uniqueは `(ownerId, sourceHash)` とする。
statusはprocessing、completed、failedを使う。
`import_record` にrunId、sourceKey、sessionId、sourceLocation、provenanceを置き、`(runId, sourceKey)` をuniqueにする。
個々のset由来情報はprovenanceのset ID別項目へ保存し、JSONはアプリが生成した検証済みの値だけを入れる。

`technique_log` はid、sessionExerciseId、ruleSnapshot、status、additionalRep、noteを持つ。
ruleSnapshotには移行時に分かった規則だけを保存し、欠損を現在の規則で補完しない。
履歴詳細でtechniqueとlegacy_assumed_equal、日付精度、missingを表示する。
通常の推薦とM7のPR対象へtechniqueが混ざらないテストを追加する。

### 登録順と再実行

1. 全件をparseして致命的errorが0件であることを確認する。
2. ownerと参照program/cycle/slotの対応を確認する。
3. 完了済みの同じhashがあれば既存結果を返して書き込まない。
4. processingのrunを作り、IDはrunとsourceKeyから再実行可能な対応を維持する。
5. 一つのsessionとその子、import_recordを同じbatchで登録する。
6. session単位で完了済みsourceKeyを飛ばし、失敗時はその位置から再開する。
7. 件数照合とforeign_key_check相当の整合性確認後にrunをcompletedへ更新する。

XLSX全体を一回の巨大batchへ詰めない。
複数batchの途中データを公開しないため、processing/failedのrunに属するsessionを履歴、推薦、分析、進行の全queryから除外する。
この除外をworkout開始、offline template、cycle draftの全履歴取得にも反映する。
途中で中断した取込が現在cycleの進行に影響しないことをintegration testで確認する。
本番では取込専用の過去cycleを使い、現在activeなcycleへ自動で追記しない。

別hashの更新版XLSXは同一記録を含み得る。
hashだけではその重複を防げないため、既存importとの日付、cycle、Week、Dayの重なりをdry-runで検出し、重なった場合はapplyを停止する。
差分取込や上書きはMVPで実装せず、対象範囲を確定したファイルで再実行する。

### 受入テスト

- 同一hashを二回applyして、session/set/technique件数が増えない。
- 2session目のbatchで失敗させ、再実行で1session目を重複登録しない。
- processingの記録が履歴、分析、推薦、Day進行に見えない。
- nullと0、1900/1904日付方式、保存済み結果なし数式を区別する。
- 左右同値補完に印が残り、詳細で確認できる。
- 同じ記録を含む別hashファイルは重複候補として拒否する。
- 他ownerのcycleやslotへ紐付けた入力を拒否する。
- dry-run前後でDBの全対象テーブル件数が不変である。

## M8-4 本番移行と照合

M9-3で確認したバックアップを取得し、端末outboxと競合を解消してから本番取込へ進む。
実行対象のowner、D1、sourceHash、取込件数、warning承認内容をレビューできる形にし、本番applyは所有者の明示承認後に行う。
承認は具体的なファイルと対象DBについて得る。

取込後はsheet別、Week別、kind別の件数を比較する。
最初と最後のsession、左右種目、欠損、technique、体重、メモを各1件以上、元ファイルと画面で照合する。
重量やREPの合計だけで全項目移行を保証しない。
Git管理するGUIDEには手順、件数の整合判定、warningの種類、未確認事項を残し、個人値を残さない。

## M9-1 セキュリティ監査

`src/server` の全 `createServerFn` とauth routeを列挙し、関数ごとにmethod、認証、owner条件、入力schema、書込競合制御を表へ記録する。
M7の取得と編集、M8のCLI、M6のsyncとleaseも対象とする。
既存ownerMiddlewareの利用だけで子レコード認可まで済んだと判断せず、実際のqueryを追う。

| 脅威 | 実装箇所と検証 |
| --- | --- |
| 他ownerのIDによる読込/更新 | 全入口で他owner IDを指定し、応答とDB不変を確認 |
| 外部originからの書込 | Start/Better Authの現行保護を確認し、不足するorigin検証を共通入口へ追加 |
| 同期payloadによる過大負荷 | 件数とbodyサイズの上限を設け、過大入力をDB処理前に拒否 |
| 認証、同期への大量呼出し | 対象環境で使用可能なレート制限を公式資料で確認し、429と再試行を検証 |
| スクリプト注入 | メモをHTMLとして描画しない。外部URLは既存許可schemeを検証 |
| エラー監視への個人値流出 | removePiiへ架空payload、URL、メモを渡して削除を検証 |
| Service Workerの個人情報キャッシュ | 認証/Server Function応答がCache Storageへ入らないことをE2Eで確認 |

レート制限の初期設計値は認証30回/分/IP、同期60回/分/ownerとし、通常操作と再送の試験で調整する。
Workerのメモリ上カウンタを全体の制限として扱わない。
利用可能な基盤の制限範囲と費用を確認してから実装方式を確定する。
429でoutboxを削除せず、Retry-Afterに従って再送する。

現在のCSPにはscript-srcのunsafe-inlineがある。
SSRのスクリプト生成とnonce対応を調べ、対応できる場合はリクエストごとのnonceへ変更する。
単に削除してhydrationやオフライン起動を壊さない。
通常SSR、ログイン、offline shell、SW更新をproduction buildで検証する。

## M9-2 CIと費用

既存CIにはSHA pinと `contents: read` があるため維持する。
fork由来PRへ本番secretを渡さず、deploy権限は保護した本番jobだけへ付与する。
現在のCIのPWAテストはpreview指定が必要なので、`PLAYWRIGHT_USE_PREVIEW=1` の実行を追加し、skipされた成功を完了条件にしない。
mainの検査成功後にだけmigrationとdeployが行われる構成を確認する。
破壊的migrationは自動適用へ載せず、互換性とバックアップをレビューする。

Cloudflare、Sentry、GitHubの現在のプランと課金設定を管理画面で確認する。
料金と無料枠は変わるため、本書には固定値を転記しない。
支払手段、追加課金の可否、上限停止設定、通知先を確認し、GUIDEへ確認日と判定を残す。
予算通知だけを処理停止の保証としない。
停止設定が存在しないサービスは、その制約を明記し、従量課金を有効化せず運用する。

## M9-3 更新、rollback、バックアップと復元

アプリ更新とDB復元を別手順にする。
古いアプリへ戻しても、新しいDB列や端末outbox形式が自動で戻るわけではない。
公開前に旧clientのmutationを新serverへ送る互換テストと、旧IndexedDBを新clientで開く復元テストを行う。

### 更新の手順

1. 端末保存形式、mutation、migrationの互換性を確認する。
2. D1バックアップの取得先と復旧点を確認する。
3. 追加型migrationを適用し、互換serverを公開する。
4. SWをwaitingに置き、進行中/一時中断中sessionと未同期記録がある端末で強制reloadされないことを確認する。
5. 完了と同期の後に更新を操作し、新clientでsnapshotが読めることを確認する。

### 復元の演習

1. 現行WranglerとCloudflare公式資料でバックアップ/復元機能と保持期間を確認する。
2. 対象D1と復旧点を記録し、取得物はGit管理外のアクセス制限した場所へ保存する。
3. 本番を上書きせず、復元用の隔離DBへ復元する。
4. schema、owner別件数、外部キー、最近のsession、import_runの整合性を確認する。
5. 復元DBを使ったログイン以外の主要データフローを架空データで検証する。
6. 本番復旧時には新規書込を止め、旧端末outboxを保持したうえで再同期の可否を判断する。

DBを過去へ戻すとsync_mutationの成功記録も巻き戻る。
既に同期済みだった操作の再送や、サーバーに存在しないrevisionを持つ端末を自動適用しない。
復旧後の競合保持と再認証の案内を手順へ含める。
実際の復元コマンド、所要時間、結果は演習時にGUIDEへ記録し、未実施の成功を書かない。

## M9-4 アクセシビリティと実機運用

キーボードでログイン後の今日、履歴、編集、進捗、同期再試行を操作する。
フォーカス表示、入力エラーの関連付け、グラフの表表示、状態の文言、200%拡大を確認する。
タップ領域は最低44px、320px幅と横向きで完了ボタンが操作可能であることを確認する。

iPhone Chromeから追加したホーム画面PWAで次を実施する。

| シナリオ | 完了の証拠 |
| --- | --- |
| オンライン準備後に機内モードで開始から完了 | 記録が端末へ残り、復帰後のDB件数が一致 |
| REST中に強制終了して再起動 | 同じsessionとdeadlineから復元 |
| バックグラウンドでREST期限を超過 | 復帰後に終了表示、音なしでも状態が分かる |
| 端末AからBへ引継ぎ | 同期地点が一致し、Aの未同期記録が消えない |
| 記録中に新SWが待機 | 強制更新なし、終了後に更新可能 |
| 保存容量不足または永続化拒否 | 保存できていない操作を保存済みと表示しない |
| 履歴編集から進捗再表示 | 値が更新され、進行中sessionの処方は維持 |

実機のOS、ブラウザ、実施日、成功/失敗、再現手順をGUIDEへ残す。
実機で失敗したデータ保存、同期、起動の問題が残る間は運用開始しない。
次cycleを確定する前に、取込済み履歴からの提案を所有者が確認する。

## 検証とAstraへの依頼単位

以下は実装後に実行するコマンドであり、この設計作成で成功を確認した記録ではない。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
PLAYWRIGHT_USE_PREVIEW=1 pnpm test:e2e
git diff --check
```

DB変更時は生成されたmigrationをレビューしてからlocalへ適用する。
remote migration、deploy、本番import、復元は別の明示的な運用作業として扱う。

Astraへは次の形式で一つずつ依頼する。

```text
docs/M7_M9_IMPLEMENTATION_DESIGN.md の M7-1 を実装してください。
まず関連ファイルと既存TODOを読み、変更箇所を確認してください。
指定された入力契約、owner境界、テストケースを満たしてください。
実装後に該当TODOとGUIDEへ実施内容と実際の検証結果を記録してください。
別タスクの先行実装や本番への反映は含めません。
```

コードレビューでは、仕様と値の一致、他ownerからの隔離、競合時のDB不変、欠損と0の区別、既存M6への回帰を確認する。
実ファイル固有のセル対応、採用ライブラリの互換性、料金設定、実機動作は各タスクの確認事項として残す。
それ以外の通常のファイル配置とUI実装は、本書の契約に沿って進める。
