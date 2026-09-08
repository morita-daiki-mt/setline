# M7 履歴と分析 TODO

## 目的と範囲

完了済みの実績を閲覧、修正し、種目と体重の推移を確認できるようにする。
M6は完了済みを前提とする。
[詳細設計](../M7_M9_IMPLEMENTATION_DESIGN.md)のM7-1からM7-5に従う。

## 実施項目

- [x] M7-1レビュー：owner境界、ページ単位の集計、フィルター変更時の競合、詳細の欠損表示を検証して修正する。
- [x] M7-1：owner付き履歴一覧、cursor、フィルター、詳細と受入テスト。
- [ ] M7-2：完了後編集、revision競合、取消と復元の接続。
- [ ] M7-2：未開始templateのfingerprint、開始時の再確認、旧形式互換と競合テスト。
- [ ] M7-3：分析の純粋関数と数値表のテスト。
- [ ] M7-4：進捗、体重、overlay、グラフと同値の表、レスポンシブ。
- [ ] M7-5：M6回帰、全検査、GUIDEと索引の更新。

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

2026-09-08にM7-1を実装した。

- `history-functions.ts`にowner付き履歴一覧と詳細取得を追加した。
- 一覧はDB側でJST日付、cycle、種目、取消状態を絞り、`startedAt`と`id`のcursorでページングする。
- 詳細は既存の`loadWorkout`を使い、過去の種目名と処方snapshot、readiness、review、tombstoneを返す。
- 履歴route、一覧、詳細、desktop E2Eを追加した。
- `pnpm typecheck`、`pnpm lint`、`pnpm test`（13ファイル、79テスト）、`pnpm build`、previewの履歴E2E（2件）を実行し、成功した。

同日のレビューで、全履歴のset集計をページ単位に限定し、フィルター変更中の古い応答混入、詳細のundefined表示と体重単位を修正した。
`pnpm test`（13ファイル、80テスト）、`pnpm typecheck`、`pnpm lint`、本番buildが成功した。
previewの履歴E2EはPCとモバイルで成功し、遅延取得の成功応答を確認する強化後のテストも両方で成功した。
実装と検証結果は[GUIDE](../GUIDES/M7_HISTORY_AND_ANALYTICS.md)へ記録した。
