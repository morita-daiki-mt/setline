# M2 D1と認証 TODO

## 目的

Cloudflare D1をデータの正本として接続し、GitHub OAuthで許可された所有者だけが自分のデータへアクセスできる境界を作る。

## 今回の範囲

- Drizzle schemaとmigration
- Better AuthのD1接続とGitHub OAuth
- GitHub numeric user IDによるallowlist
- Server Functionで再利用するowner認可middleware
- セキュリティヘッダー
- Sentryへ送るイベントからの個人情報除去
- Cloudflare Free環境へのD1作成、migration、Secrets登録、初回deploy
- 認証、owner認可、Secret非露出の検証

## 実施項目

- [x] D1 binding、Drizzle schema、migrationを追加する
- [x] Better AuthをD1へ接続し、GitHub OAuth routeとログイン画面を追加する
- [x] GitHub numeric user ID allowlistをOAuth完了前に検証する
- [x] session由来のowner IDだけを使う認可middlewareを追加する
- [x] 別ownerのデータを取得できないintegration testを追加する
- [x] CSP、frame制御、MIME sniffing防止、referrer policyを全responseへ付与する
- [x] Sentry eventからuser、request、query、body、個人値を除去する設定とtestを追加する
- [x] Secretがclient bundle、ログ、Git追跡対象へ含まれないことを検証する
- [x] local D1へmigrationを適用する
- [x] remote D1を作成してmigrationを適用する
- [x] GitHub OAuthのClient ID、Client Secret、production URLをCloudflareへ登録する
- [x] Cloudflare Free環境へ初回deployし、認証routeを確認する
- [x] GitHub OAuth Appへ本番callbackを追加し、許可accountのloginを確認する
- [x] 実装GUIDEを作成し、検証結果を記録する
- [x] サブエージェントレビューでMUSTがなくなるまで、最大5回修正する

## 完了条件

- 許可されたGitHub numeric user IDだけがsessionを作成できる
- 認証済みユーザーが別owner IDのデータを直接指定しても取得できない
- 認証Cookieと全responseに設計済みのセキュリティ属性が付く
- Secret、request body、個人データがclient bundle、ログ、Sentry eventへ含まれない
- local検証とremote deployの実行結果が区別して記録されている
- [M2実装ガイド](../GUIDES/M2_AUTHENTICATION.md)から判断理由と再現手順を確認できる

## 今回作らないもの

- M3以降の種目、プログラム、サイクル用table
- 複数ユーザー向けのallowlist管理画面
- 独自のOAuth、session、CSRF実装
- Sentry Session Replay、ユーザー行動分析、source map upload
- Terraform、独自domain、複数環境

## 現在の阻害事項

- なし。全項目は完了したが、mainへ未反映なのでTODOを残す。
