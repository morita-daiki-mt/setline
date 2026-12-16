# M3 種目、プログラム、サイクル TODO

## 目的

ユーザーが自分の種目とプログラムを登録し、初回または前サイクルから継承した選択を確認して、Week 1目標を承認したサイクルを作成できるようにする。

種目やプログラムの後日変更が、確定済みサイクルの設定snapshotへ影響しない境界を作る。

## 今回の範囲

- owner所有の種目master（重量形式、kg単位、最小刻み、メモ、URL）
- program、day、slot、rule、optionのDBモデル
- cycle、slot selection、Week 1 targetの作成と確定
- 初回setup、前サイクル選択の継承、枠ごとの差し替え
- 確定時の設定snapshotと過去snapshotの不変性
- Zod入力検証とownerMiddlewareによる読み書き境界
- サイクル設定UI（未設定行、差し替え、種目設定、Week 1目標、確定）
- Drizzle migration、最小のdomain/API integration test、実装GUIDE

## 実施項目

- [x] schemaへ種目、プログラム、サイクル関連tableを追加する
- [x] owner境界とZod validationを適用したM3 Server Functionsを追加する
- [x] 初回setupと前サイクル継承、枠ごとの差し替えを実装する
- [x] 確定時に種目、slot、rule、targetのsnapshotを保存する
- [x] サイクル設定UIから選択、設定編集、Week 1目標修正、確定を行えるようにする
- [x] migrationを生成してlocal D1へ適用する
- [x] 初回、継承、差し替え、snapshot不変、owner分離、入力validationを検証する
- [x] GUIDEを作成し、READMEとTODOからリンクする
- [x] lint、typecheck、test、buildを実行する
- [x] サブエージェントレビューでMUSTがなくなるまで、最大5回修正する

## SHOULD追補

実動線を確認し、M3の範囲に収まる高価値の改善だけを追加する。

- [x] 初回セットアップ後も既存formから種目と別プログラムを追加できる導線を追加する
- [x] サイクル設定の行エラーを該当入力へ`aria-invalid`と`aria-describedby`で関連付ける
- [x] 種目とプログラムの保存中に送信ボタンを無効化し、連打による重複登録を防ぐ
- [x] 空の`programId`を含むURLを初回setupへ戻す

次の項目は実装を増やす効果が小さいため見送る。

- `Promise.all`のrace testへbarrierを追加すること。同期`DatabaseSync` adapterでも両リクエストはbatch前のreadを終えてから進み、unique制約による409を確認できる。barrier専用adapterを追加する複雑さはM3に見合わない。
- 同じ`clientMutationId`へ異なるpayloadを拒否すること。現行GUIDEの契約は初回結果を返すことであり、payload hash列とmigrationを追加する必要があるため、M3では契約を維持する。
- `readProgram`のN+1をまとめること。slot上限20件の現在実装は`makeCycleDraft`全体で最大41 read queryに収まり、D1 Freeの50 read query上限を超えない。

## 完了条件

- 初回setupで各slotの種目を選び、Week 1目標を確定できる
- 次サイクルのdraftが前サイクルのslot選択を継承し、任意のslotだけ差し替えられる
- 種目設定とWeek 1目標を確定前に確認・修正できる
- 後から種目masterやプログラムを変更しても確定済みcycle snapshotが変わらない
- 認証sessionのownerだけが対象データを読み書きできる
- M4のsession開始やM5の推薦計算を先行実装していない

## 今回作らないもの

- M4のworkout session開始、セット記録、Day/Week進行
- M5の推薦エンジン、過去実績比較、自動目標算出
- M6のIndexedDB、outbox、オフライン同期
- 購入教材固有の種目、プログラム、seed、Privateデータ
- 複数プログラムの共有、販売、公開

## 実装記録

実装と検証が完了した項目だけを更新する。

GUIDE: [M3: 種目、プログラム、サイクル](../GUIDES/M3_PROGRAMS_AND_CYCLES.md)

## 現在の阻害事項

- なし。全項目が完了し、mainへ反映済み。

## 種目候補の読み込み

- [x] 日ごとの種目枠と枠ごとの候補を先にまとめ、所有者の条件と表示順を維持する。

プログラムの保存形式は変更しない。
[実装記録](../GUIDES/M3_PROGRAMS_AND_CYCLES.md)
