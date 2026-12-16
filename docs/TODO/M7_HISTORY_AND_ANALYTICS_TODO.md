# M7 履歴と分析 TODO

## 目的と範囲

完了済みの実績を閲覧、修正し、種目と体重の推移を確認できるようにする。
M6は完了済みを前提とする。
[詳細設計](../M7_M9_IMPLEMENTATION_DESIGN.md)のM7-1からM7-5に従う。

## 実施項目

- [x] M7-1レビュー：owner境界、ページ単位の集計、フィルター変更時の競合、詳細の欠損表示を検証して修正する。
- [x] M7-1：owner付き履歴一覧、cursor、フィルター、詳細と受入テスト。
- [x] M7-2：完了後編集、revision競合、取消と復元の接続。
- [x] M7-2：未開始templateのfingerprint、開始時の再確認、旧形式互換と競合テスト。
- [x] M7-3：分析の純粋関数と数値表のテスト。
- [x] M7-4：進捗、体重、overlay、グラフと同値の表、レスポンシブ。
- [x] M7-5：M6回帰、全検査、GUIDEと索引の更新。

## 完了条件

- 他ownerの履歴を取得、変更できない。
- 編集後の未開始推薦が更新され、開始済みsnapshotは変わらない。
- 同時編集と古いtemplateを上書きせず扱える。
- 分析値の数値テストが通り、モバイルとPCで表からも値を確認できる。

## 今回作らないもの

- 履歴全体のオフラインキャッシュ。
- 所定外set追加、過去処方の再生成、独自グラフ基盤。
- XLSX取込と本番運用作業。

## 実装記録

2026-09-08にM7-1からM7-5までを実装した。

- 履歴詳細にset、readiness、reviewの編集を追加し、owner、status、revisionを条件にしたD1 batchで保存するようにした。
- 取消と復元は既存の状態遷移を再利用し、古いrevisionの保存を409で拒否する。
- 未開始templateに履歴と選択内容から生成したSHA-256の`sourceFingerprint`を含め、オンライン開始時に再確認する。
- 旧templateにfingerprintがない場合は、オンラインで最新templateを取得してから開始する。
- 分析は`src/domain/analytics.ts`の純粋関数に分離し、重量、e1RM、REP PR、同RPE、サイクルoverlay、体重を計算する。
- `/progress`のServer FunctionはJSTの既定90日、最大366日、最大10000 setを適用し、ownerに属する種目とcycleだけを選択肢として返す。
- 進捗画面は依存ライブラリを追加せず、SVGグラフと同じ値のアクセシブルな表を表示する。
- 履歴編集、分析値、古いtemplateの競合、M6のオンラインとオフライン動作を統合テストとE2Eで検証した。

Astra lowレビューのローカル修正として、fingerprint検証後の履歴revision変化を開始batchの条件でも拒否し、旧形式の未同期startは競合として保持するようにした。
completed work setの重量・REP欠損を拒否し、未変更の移行setを履歴メモ編集から再送せず、欠損completedAtを上書きしないようにした。
cycleフィルター時のREP PR基準、サイクルoverlay、PRとREPの補足表示、スキップ理由の初期値も修正した。
サイクルoverlayはslot単位に系列を分け、欠損したWeek/Dayを線で接続しないようにした。
線の連続性は共通x軸の添字ではなく、各slotの予定Day位置で判定する。
期間より前のREP PR履歴は重量形式と重量ごとの最大REPへ集約し、履歴件数が多くても表示期間の検索を拒否しないようにした。

実装と検証結果は[GUIDE](../GUIDES/M7_HISTORY_AND_ANALYTICS.md)へ記録した。

以下のコマンドを実行し、すべて成功した。

- `pnpm generate-routes`
- `pnpm test`（17ファイル、105テスト）
- `pnpm typecheck`
- `pnpm lint`
- `pnpm build`
- `PLAYWRIGHT_USE_PREVIEW=1 PLAYWRIGHT_PORT=3010 pnpm test:e2e`（PCとモバイル、14件）

## 履歴の読み取りやすさ

- [x] スマホで日付と種目を確認し、実施数、時間、体重を同じ順に比較できるようにする。
- [x] PCの実施数とスキップ数を別の列に揃える。保存内容は変更しない。
- [x] 履歴の詳細への移動、編集、絞り込みを検証する。

[実装ガイド](../GUIDES/M7_HISTORY_AND_ANALYTICS.md)

## 詳細のコンディション

- [x] 体重、睡眠、疲労を横に並べ、スマホで実績までのスクロールを減らす。旧記録と編集操作を維持する。

## 共通処理の整理

- [x] D1 の読み取り、HTTP エラー、日付検証、RPE の定義、分析 SQL の重複を減らす。
- [x] 所有者の絞り込み、日付の境界、比較対象をテストとレビューで確認する。
- [x] 進捗グラフ間で対象セットの絞り込みと並べ替えを共有し、集計結果を変更前と照合する。

画面と保存形式は変更しない。
[実装記録](../GUIDES/M7_HISTORY_AND_ANALYTICS.md)
