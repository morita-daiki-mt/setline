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
TODOはActiveのまま維持します。
