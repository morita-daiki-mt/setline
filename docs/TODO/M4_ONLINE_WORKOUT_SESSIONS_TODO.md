# M4 セッションのオンライン版 TODO

## 目的

ユーザーが確定済みサイクルから次のDayを開始し、オンライン接続中に所定セットの実績を最小操作で記録できるようにする。

中断、部分完了、取消、復元を含むセッション状態とDay、Week進行をD1へ保存し、取消済みセッションを進行から除外する。

## 今回の範囲

- 現在Weekと完了実績に基づく次Day提案
- セッション開始時の種目、セット、処方値snapshot
- 任意の種目順でのセット記録
- ウォームアップの完了と理由付きスキップ
- 重量、通常REP、左右REP、RPEの入力
- RPE選択によるワークセット完了とdeadline式REST timer
- 一時中断、再開、通常完了、部分完了
- 論理取消と復元
- 完了実績に基づくDay、Week進行
- owner境界、入力検証、状態遷移のintegration testとE2E
- Drizzle migrationと実装GUIDE

## 実施項目

- [x] schemaへセッション関連tableを追加する
- [x] M4の状態遷移とDay、Week進行を実装する
- [x] owner境界とZod validationを適用したServer Functionsを追加する
- [x] 今日、セッション概要、種目進行、REST、終了操作を実装する
- [x] migrationを生成してlocal D1へ適用する
- [x] 全状態遷移、取消除外、owner分離、入力validationを検証する
- [x] GUIDEを作成し、READMEとTODOからリンクする
- [x] lint、typecheck、test、build、E2Eを実行する
- [x] サブエージェントレビューと修正を5回実施する

## 完了条件

- 推薦どおりのワークセットをRPEの1タップで完了できる
- 種目を所定順以外でも開始できる
- ウォームアップ、ワークセット、左右種目、REST、理由付きスキップを記録できる
- 一時中断、再開、完了、部分完了、取消、復元の状態遷移を確認できる
- 取消済みセッションが次Dayと次Weekの進行へ影響しない
- 認証sessionのownerだけが対象データを読み書きできる

## 今回作らないもの

- M5の過去実績比較、増量、減量、セット番号別推薦、ウォームアップ生成規則
- M6のIndexedDB、outbox、冪等sync、revision競合、lease、端末引継ぎ
- M7の履歴一覧、完了後編集、分析グラフ
- 所定外の追加ワークセット
- 強度テクニック固有の入力UIとスーパーセット進行

M4ではM3で承認したWeek 1目標を後続Weekにも据え置いて使い、M5で推薦値を置き換えられるsnapshot境界だけを作る。

ウォームアップ生成規則はM5の範囲なので、M4ではワーク重量に対する単一の準備セットを作らず、設定済みデータがないセッションではウォームアップなしとして扱う。

## 実装記録

実装と検証が完了した項目だけを更新する。

[`M4 セッションのオンライン版`](../GUIDES/M4_ONLINE_WORKOUT_SESSIONS.md)へ、設計判断、migration、検証結果、5回のレビュー記録を残した。

unitとintegration testは12 files、最終修正後は38 testsが成功した。

desktopとiPhone 13相当のmobileで、未認証redirectとオンラインセッション遷移の4 E2E testsが成功した。

`0005`と`0006`は既存local D1とE2E用local D1へ適用した。

remote D1へのmigrationとdeployは実行していない。

## 現在の阻害事項

- なし。
