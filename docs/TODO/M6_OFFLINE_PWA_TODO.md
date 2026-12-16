# M6 オフラインPWA TODO

## 目的

通信が切れた状態でも、同期済みのセッションを端末へ保存し、セット記録を最後まで続けられるようにする。

通信復帰後は、端末で先に保存したmutationをowner境界付きで冪等に適用し、revision競合を上書きせず隔離する。

## 今回の範囲

- manifestとホーム画面向けメタデータ
- app shellと静的アセットのprecache
- Dexieによるbootstrap、active session、outbox、conflict、meta保存
- オフライン中のセッションsnapshot復元
- clientMutationId付きoutboxとowner認可済み冪等sync
- baseRevisionのCASと競合隔離
- 未同期件数、同期中、同期失敗、競合、オフライン状態の表示
- session leaseの取得、期限更新、オンライン端末引継ぎ
- Service Worker更新のセッション中reload抑止と終了後通知
- REST deadlineを使ったタイマー再計算
- 同期、競合、lease、復元、timerの最小テスト

## 実施項目

- [x] Dexie依存とvite-plugin-pwa依存の必要性を確認して追加する
- [x] D1へdevice、session_lease、sync_mutation、sync_conflictを追加する
- [x] IndexedDB schemaとmutation envelopeを実装する
- [x] bootstrapとactive sessionの保存、読み出し、復元を実装する
- [x] syncMutationsをownerMiddleware、Zod、clientMutationId、CAS付きで実装する
- [x] lease取得、更新、端末引継ぎと未同期mutation隔離を実装する
- [x] オフライン操作をoutboxへ保存し、onlineとvisibility復帰でflushする
- [x] manifest、precache、更新通知を実装する
- [x] deadline timerを再起動、background復帰後に復元する
- [x] unit、integration、E2E可能範囲とlint、typecheck、buildを実行する
- [x] GUIDEを作成し、READMEとTODOからリンクする

## 完了条件

- オフラインでセッションを最初から最後まで端末へ記録できる
- アプリ強制終了後も進行中sessionとREST deadlineを復元できる
- 同じclientMutationIdの再送でsetが重複しない
- baseRevision不一致を自動上書きせずconflictへ隔離できる
- 同期済みrevisionから別端末へleaseを移せる
- セッション中のService Worker更新で強制reloadしない
- 認証sessionのownerだけがsyncとleaseを実行できる
- iPhone Chrome実機の確認結果を未確認として正確に記録する

## 今回作らないもの

- Background Syncだけに依存した送信
- 認証レスポンスや個人APIレスポンスのCache Storage保存
- 競合payloadの自動マージ
- 複数ownerや公開API
- Web Push、通知、M7の履歴・分析
- iPhone実機での手動確認（この環境では実行できない）

## 実装記録

実装・検証した項目だけを更新する。

2026-09-08に、このタブで実装と確認を引き継ぎました。
以後、サブエージェントは使用していません。
型チェック、lint、75テスト、desktop/mobile E2E計8件が成功しました。
E2Eではビルド済みpreviewを使っています。

GUIDEは[`M6 オフラインPWA`](../GUIDES/M6_OFFLINE_PWA.md)へ記録する。

## 現在の阻害事項

iPhone実機での強制終了後の復元、RESTとバックグラウンド復帰、端末引継ぎは未確認です。
M6の変更はmainへ反映済みです。

## 端末データの消去と同期

- [x] 利用者切り替えとログアウトで消去対象を共通化し、切り替え時の所有者登録とログアウト時のロックを維持する。
- [x] セットとセッションの変更を同じ関数で送信待ちに登録し、対象 ID とリビジョンを検証する。
- [x] 同期時に送信待ちの先頭だけを取得し、再試行と競合時の保存を確認する。
- [x] 応答が空の場合や操作 ID が一致しない場合に未送信の記録を保持する。

保存形式と送信順を維持する。
[実装記録](../GUIDES/M6_OFFLINE_PWA.md)

## 同期端末の登録

- [x] 同じ所有者が同じ端末を同時に初回登録しても両方のリクエストが成功することを確認する。
- [x] 所有者を確認して端末名を更新し、別の所有者の端末情報を変更しないことをテストする。
- [x] 初回取得と同期で未解決の競合件数を同じ条件で数える。

端末 ID と最終同期時刻は維持する。

## ブラウザ側の端末登録と同期

- [x] ブラウザで初回取得が重なっても同じ端末 ID を返すことを確認する。
- [x] 端末情報の取得失敗を同期エラーとして表示し、再試行できることをテストする。
- [x] 同期終了時の通知を1回にまとめる。

[端末 ID の発行と同期通知](../GUIDES/M6_OFFLINE_PWA.md#端末-id-の発行と同期通知)

## 初回表示とオフライン保存の軽量化

警告のしきい値とキャッシュの対象は維持し、ブラウザへ配信するコードを減らす。

- [x] サーバーの入力検証を維持し、メイン JS を 500 kB 未満にする。
- [x] 使用しているボタンとテーマに必要な CSS を残してサイズを比較する。
- [x] オフライン起動、同期、PC とスマホの記録操作を確認する。

[実装と測定結果](../GUIDES/M6_OFFLINE_PWA.md#初回表示とオフライン保存の軽量化)

## 同期の終了直前に追加した記録

- [x] 競合一覧の取得中に追加した操作を、オンラインで次の操作や再接続を待たずに送信する。

[再現手順と修正結果](../GUIDES/M6_OFFLINE_PWA.md#同期の終了直前に追加した記録)
