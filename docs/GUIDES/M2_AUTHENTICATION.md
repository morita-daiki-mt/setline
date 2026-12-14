# M2: D1と認証

## 1. 概要

M2では、Cloudflare D1を認証データの正本とし、許可されたGitHubアカウントだけがSetlineへ入れる境界を追加した。

実装済みなのは、Drizzle migration、Better Auth、GitHub numeric user ID allowlist、owner認可middleware、全responseのセキュリティヘッダー、Sentry送信前のPII除去である。

Cloudflareにはremote D1を作成してmigrationを適用し、Better AuthとGitHub OAuthの必須値をSecretとして登録した。

初回deploy後に本番callbackを追加し、許可GitHub accountの対話loginとsession作成まで確認した。

## 2. D1とDrizzle migration

認証tableは [`src/db/schema.ts`](../../src/db/schema.ts) で定義し、生成済みSQLを [`drizzle/`](../../drizzle) に置いた。

実行コマンド:

```sh
pnpm db:generate
pnpm db:migrate:local
pnpm db:migrate:remote
```

Drizzle schemaを正本にすると、table定義の差分をreviewでき、localとremoteへ同じSQLを適用できる。

Better Authのtable生成を実行時に任せる案もあるが、本番で暗黙のschema変更を起こさず、migration履歴をGitで管理するため採用しなかった。

remote D1はAPACに `setline` として作成し、`0000_slimy_satana.sql` の11 commandsを適用した。

## 3. Better AuthとGitHub OAuth

認証routeは `/api/auth/$` でBetter Authのhandlerへ委譲し、clientは公式のReact clientを使う。

独自のOAuth state、code交換、session cookieは実装していない。

この判断により、OAuthとsessionのセキュリティ処理を既存libraryへ任せ、Setline固有のコードをallowlistとowner境界へ集中できる。

GitHub OAuth Appには次のcallback URLを登録する。

```text
local:      http://localhost:3000/api/auth/callback/github
production: https://example.com/api/auth/callback/github
```

ローカル値は、Git管理外の `.dev.vars` へ設定する。

```sh
cp .dev.vars.example .dev.vars
```

E2Eでは実Secretを使わず、追跡可能なtest fixtureをコピーする。

```sh
cp .dev.vars.test.example .dev.vars
```

本番値は、値をcommand line引数へ書かず対話入力する。

```sh
pnpm exec wrangler secret put BETTER_AUTH_SECRET
pnpm exec wrangler secret put BETTER_AUTH_URL
pnpm exec wrangler secret put GITHUB_CLIENT_ID
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET
pnpm exec wrangler secret put GITHUB_ALLOWED_USER_ID
pnpm exec wrangler secret put SENTRY_DSN
```

`SENTRY_DSN` はSentryを使う場合だけ必要であり、未設定ならSentry wrapperは送信を行わない。

## 4. numeric GitHub user ID allowlist

allowlistはGitHubのlogin名ではなくnumeric user IDを比較する。

login名は変更できるがnumeric user IDはアカウントの識別子として安定しているためである。

Better Authの `user.validateUserInfo` でOAuth providerとprofile IDを検証し、不一致ならuserとsessionを作る前に拒否する。

アプリ内でsession作成後に弾く案では、不要なuserやaccount recordがD1へ残るので採用しなかった。

## 5. owner認可

認可にはclientから渡されたowner IDを使わず、検証済みsessionの `user.id` だけを使う。

Server Functionは `ownerMiddleware` を適用し、contextからowner IDを受け取る。

各requestではsessionに紐づくGitHub account IDをD1から読み、現在のallowlistと再照合する。

allowlistから外したuserは、期限内の既存sessionを持っていても次のServer Functionで未認証扱いになる。

データ取得では、record IDだけでなくowner IDも同じqueryの条件へ含める。

```sql
SELECT value FROM owned_record WHERE id = ? AND owner_id = ?
```

routeごとに同じsession処理を書く案は短期的には簡単だが、付け忘れが別ownerのデータ漏えいになるため、共有middlewareへ集約した。

## 6. セキュリティヘッダー

custom server entryでWorker responseへCSP、frame制御、MIME sniffing防止、referrer policy、HSTSを付与する。

Cloudflare Static AssetsはWorker entryを通らないため、同じ値を [`public/_headers`](../../public/_headers) に定義した。

unit testでWorker用定義との一致を検査し、build previewのfingerprint CSS responseでも全headerを確認した。

CSPの `script-src` と `style-src` には、現在のTanStack StartのSSR出力とUI libraryに必要な `'unsafe-inline'` を残した。

nonceを導入して除去する作業は、CSPをさらに強化するM9で行う。

## 7. SentryのPII除去

Sentryは `sendDefaultPii: false` とし、`beforeSend` でuser、request、message、breadcrumb、context、extraを削除する。

exception messageも固定文へ置き換えるため、request body、memo、重量、REP、token、SQL断片を送らない。

必要なfieldだけを個別に伏せる案は、新しいfieldを追加したときに除去漏れが起きる。

MVPでは障害件数とstackを残せればよいので、送らないfieldを広く取る方を選んだ。

## 8. サブエージェントレビュー

レビューはMUSTがなくなるまで最大5回行い、各roundの結果と修正内容をこの節へ追記する。

文書とE2Eの事前監査では、M2 GUIDE不足、staleなM1 E2E、進捗表示の不一致がMUSTとして挙がった。

これらは本GUIDE、未認証redirect E2E、READMEとTODOの更新で修正した。

Round 1では、既存sessionでのallowlist未再検証、clean CIのE2E変数不足、Static Assetsのheader迂回がMUSTとして挙がった。

共通session取得時のaccount ID再照合、CI test fixture、Static Assets用 `_headers` を追加し、unit、E2E、build previewで修正を確認した。

Round 2以降は、MUSTがなくなった時点で終了する。

Round 2ではRound 1の修正と全変更を再確認し、MUSTなしと判定された。

最大5回の条件に対して2回で終了した。

## 9. 次の作業

M2の実装と本番検証は完了した。

M3のdomain tableは、M2のowner middlewareをすべての読み書きに適用してから追加する。
