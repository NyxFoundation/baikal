# Mashu auth — GitHub OAuth web login for the participation flow

ツールの固定バージョン、`npm ci`、ローカル配信テスト、CI の API token 認証は
[deployment guide](../docs/deployment.md) を参照。以下の `npx cf` はインストール済みの
`cf@1.1.0` を使う。実行時 secrets と CI の deploy token は別に管理する。

The Mashu site stays public: browsing `design/`, reading the contracts and running
`programs/quic-encode-rv64/verify.sh` locally need no account. The auth worker adds a
*participation* login: participants prove their GitHub identity on the site. Direct CLI
submissions use a separate revocable 24-hour Mashu credential; see [participation](../docs/participation.md).
The CLI uses GitHub Device Flow and exchanges its token once. No repository write scope is requested.

Live endpoints (same worker that serves the static site):

| Route | What it does |
| --- | --- |
| `GET /login` | Redirects to GitHub with a fresh CSRF state; only `/`, `/index.html`, `/programs/quic-encode-rv64` and its `#submit` anchor are allowed as return destinations. |
| `GET /auth/callback` | Checks the `state` cookie against the echoed value, exchanges the `code` server-side, reads the public profile, discards the token, and sets a signed, `HttpOnly`/`Secure`/`SameSite=Lax` session cookie. 成功・失敗・拒否は、stateに結び付いた安全な戻り先と `lang=ja|en` へ303で戻す。失敗は固定の `auth_error` で画面に表示し、provider由来の文言やOAuthパラメーターは転送しない。 |
| `POST`-less `GET /logout` | セッションcookieを削除し、許可された `next` と `lang=ja|en` へ戻す。 Logout is nuisance-only if forged (it re-establishes nothing), which is why it stays a GET; add a CSRF token before it ever becomes destructive. |
| `GET /api/whoami` | Returns the session identity (`login`, `id`, `avatar_url`, `html_url`, `exp`) or `401` without a valid session. |

Security properties: server-side code exchange (the client secret never leaves the
worker), CSRF `state` in a separate 10-minute `HttpOnly` cookie checked at the callback,
session cookie signed with HMAC-SHA256 (`SESSION_SIGNING_KEY`) and never containing the
GitHub access token, fixed safe redirects, secrets only as runtime bindings.

## What tests cover what

`node --test auth/test/auth.test.mjs` runs the **mock-provider** suite: a stub GitHub (in
`test/mock-github.mjs`) stands in for the real endpoints inside the worker process, so
the full success flow and every failure path (denied consent, state mismatch, missing
code, token-exchange failure, profile failure, tampered or expired session, unconfigured
secrets, unsafe `next`) run deterministically without network access. These tests never
touch github.com.

**Live OAuth verification is a separate, manual step** — it needs a registered OAuth
app and is therefore an operator activity, not part of the automated suite:

1. Register the app (below), then run `npm run dev` with `.dev.vars` in place.
2. Open `http://127.0.0.1:8787/login` in a browser, approve the GitHub prompt, and land
   on `/` signed in; check `/api/whoami`, then log out and confirm `/api/whoami` is 401.
3. Repeat the denial case (choosing "Cancel") and confirm you land back on `/` with no
   session cookie, preserving the selected language and showing a retry link.

ローカル用 OAuth app の callback は `http://127.0.0.1:8787/auth/callback` に合わせる。
本番用 callback は別に維持する。mock とローカル配信のテストは実 GitHub の認可や
本番 secrets の有効性を検証しない。この CLI 移行では本番の確認・設定・公開を行わない。

## Operator setup (requires approval before running)

1. **Register a GitHub OAuth app** with callback URL `https://<your-site>/auth/callback`
   (e.g. `https://mashu.shoukitsuda.workers.dev/auth/callback`) — approval and
   registration happen outside this repository. Record the client ID and secret.
2. **Create a session signing key**: `openssl rand -base64 48`.
3. **Set runtime secrets on the deployed worker** (never in git):

   ```sh
   npx cf workers secrets update GITHUB_CLIENT_ID --worker mashu --type secret_text
   npx cf workers secrets update GITHUB_CLIENT_SECRET --worker mashu --type secret_text
   npx cf workers secrets update SESSION_SIGNING_KEY --worker mashu --type secret_text
   ```

   対話端末のマスクされた入力欄で値を渡す。`--text` 引数やログには書かない。
   この操作は本番の変更であり、上記コマンドは自動テストや dry-run の一部ではない。

4. **Local development secrets**: copy `.dev.vars.example` to `.dev.vars`, fill in the
   three values, then run `npm run dev`. `.dev.vars*` is gitignored; never paste
   real secrets into example files or the wiki.
5. **Deploy** (after merge and only with the secrets present): the existing
   `deploy.yml` workflow deploys the worker plus the static assets. If secrets are
   missing, browser auth returns to the originating page with `auth_error=unavailable`
   and the selected language; public browsing and API responses are unaffected.

Notes: the worker serves static assets through the `ASSETS` binding; the session
lifetime is 7 days; `COOKIE_INSECURE=1` exists only for plain-HTTP local testing and
must never be set on a deployed worker.

## Known limitations

- No rate limiting or abuse protection on the auth endpoints yet (concept-stage
  site; the Cloudflare edge can be configured later if the app becomes live).
- `GET /logout` is nuisance-only if forged; before logout ever grows a lasting
  effect, convert it to a POST with a CSRF token.
- The worker trusts the configured GitHub token/user endpoints; there is no
  provider allowlist beyond the constants in `auth/index.js`.
- The session cookie is a signed identity snapshot: revoking the signing key
  (set a new key via `cf workers secrets update`) invalidates every live session.

## 表示言語と安全な戻り先

全HTMLのtitleは `Mashu` に固定する。URLの単一の `lang=ja|en` を最優先し、未指定なら保存済みの有効な選択、保存がなければ従来の初期値（ホームはen、詳細はja）を使う。
不正・重複したlangは、そのページの従来の初期値へ戻す。ブラウザーは表示前に言語を適用し、URLとlocalStorageに保存する。storageが使用できなくてもURLで維持する。
ホームのhero・platform・footerの英文ブランドコピーは変更せず、言語指定を明示する。切替対象は既存の詳細ページ翻訳と認証・提出UI。

ログイン・ログアウトは `next` と `lang` を明示する。サーバーはlocalStorageを参照せず、固定のpath allowlistと厳密なlangだけを受け付ける。
OAuth stateは乱数・lang・戻り先を持ち、HttpOnly cookieとcallbackの完全一致を検証する。失敗時もcookie内の許可された戻り先を使い、callbackのnext/lang/originは参照しない。
有効なcookie文脈がない場合は `/?lang=en` が既定の戻り先。`/index.html`・`/index`・`/index/`、旧 `/program.html`、詳細のHTML・末尾slash表記もlangだけを引き継いで正規URLへ戻す。
任意のqueryは認証・正規化redirectに引き継がない。ページ上でauth_errorを除去するときだけ、従来どおり他のqueryとhashを残す（OAuth専用のcode/state/error等は除去）。

`tests/language-api.test.mjs` はHTTPとcookieを通したmock OAuth、`tests/browser-language.mjs` は両言語の成功・拒否・障害・再試行・logout・通常navigation・reloadを確認する。
