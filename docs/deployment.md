---
title: Cloudflare deployment
last_updated: 2026-12-15
tags:
  - cloudflare
  - deployment
  - operations
---

# Cloudflare deployment

Mashu の CLI は Cloudflare 公式の npm パッケージ [`cf`](https://github.com/cloudflare/cf)。
`cloudflare.config.ts` に Worker と実行時設定、`vite.config.ts` に静的ファイルの場所を定義する。
Wrangler の設定・依存・コマンドは使わない。

## Toolchain

| ツール | 固定バージョン |
| --- | --- |
| Node.js | 24.22.2（`.nvmrc`、公式配布版） |
| npm | 12.2.2（`packageManager` と CI） |
| cf | 1.1.0 |
| @cloudflare/vite-plugin | 2.0.3 |
| Vite | 8.4.3 |
| TypeScript | 7.0.2 |

`cf@1.1.0` の Node.js 対応範囲は `^22.23.0 || ^24.22.0 || ^26.12.0`。
このリポジトリでは 24.22.2 に固定する。Bun は未対応。
TypeScript 対応を無効化してビルドした Node.js では `cloudflare.config.ts` を読み込めない。
`node -p 'process.features.typescript'` が `false` の場合は公式配布版を使う。
依存更新時は各パッケージの対応範囲・CLI help を再確認し、`package-lock.json` も更新する。
GitHub Actions の checkout/setup-node はコミット SHA に固定している。

## Local checks

Node.js 24.22.2 と Python 3 を用意し、リポジトリのルートで実行する。
以下は依存インストール時に公開レジストリを使うが、Cloudflare 認証や本番リソースを必要としない。

```sh
npm install --global npm@12.2.2
npm ci
npm test
npm run typecheck
npm run build
npm run test:build
npm run deploy:dry-run
npm run test:preview
```

`npm test` はmock-provider認証、D1状態遷移、tar検査、固定metric、サイトのbehaviorテスト。
`test:build` は Build Output の Worker 名・互換性日付・アセット設定・実ファイルを確認する。
`test:preview` は生成済み Worker とアセットをローカル workerd で配信し、HTML/CSS/JS/SVG、
HTML のリダイレクト、404、認証未設定時に言語を維持する戻り先を HTTP 経由で確認する。
テスト用ディレクトリにはローカルの `.env`・`.dev.vars` や認証プロファイルをコピーしない。
GitHub OAuth の成功・失敗経路は mock-provider テストが担当し、実 GitHub の認可は行わない。

開発は `npm run dev`、生成済み成果物の目視確認は `npm run preview`。
いずれも `http://127.0.0.1:8787` を使用する。
`cf previews deploy` はクラウドへのアップロードを伴う別コマンドであり、ローカル確認には使わない。

## Preserved deployment contract

| 項目 | 設定 |
| --- | --- |
| Worker | `mashu` |
| アカウント | 従来の deploy workflow と同じ ID を `cloudflare.config.ts` に固定 |
| エントリーポイント | `auth/index.js` |
| compatibility date | `2026-11-10` |
| 静的アセット | `design/` → `ASSETS` |
| HTML routing | `auto-trailing-slash` |
| 見つからない URL | `none`（SPA への置換なし） |
| 優先順序 | アセット優先、該当しない URL は Worker へ |
| 公開先 | `https://mashu.shoukitsuda.workers.dev` |
| 自動デプロイ | `master` への push |

`cf migrate --dry-run` と実際の移行を実行し、`assets.directory` の指摘を
Vite の `publicDir: "design"` で解決した。Worker ソースと OAuth の動作は変更しない。
ビルドは `.cloudflare/output/v1/` に Worker 設定・バンドル・静的ファイルを生成する。
`cf deploy --prebuilt --dry-run --no-provision` でその成果物を検証し、
`cf deploy --prebuilt --no-provision` で同じ成果物を公開する。生成物は git 管理しない。

## CI authentication and release

`/api/*`、旧 `/program.html`、`/index.html`・`/index`・`/index/`、新プログラムURLとその `.html`・末尾slash表記をWorker優先にする。
HTMLの正規化redirectは `lang=ja|en` だけを引き継ぎ、他のqueryを転送しない。
`program.html` は308で `/programs/quic-encode-rv64` へ転送する。
`nodejs_compat` はtar-streamの標準streamを使うために有効化する。
`MASHU_D1_ID` が設定されたbuildだけDB bindingを有効にする。
受付開始にはさらに `MASHU_SUBMISSIONS_ENABLED=1` が必要。
本番migration・Device Flow・verifier Secretの準備は [submission operations](submission-operations.md) を参照。
CIは通常テストに加え、独立した `direct CLI and isolated verifier` ジョブでmock E2Eを実行する。

`.github/workflows/auth-tests.yml` は PR（fork を含む）と `master` push で動き、secrets を渡さない。
`.github/workflows/deploy.yml` は `master` push または `master` を指定した手動実行で動く。
依存インストール、テスト、ビルド、dry-run、ローカル配信の確認後、最後の deploy ステップだけに
既存のリポジトリ secret `CLOUDFLARE_API_TOKEN` を渡す。`contents: read` を維持する。
アカウントは設定ファイルに固定済みで、追加の account ID secret は不要。

`cf` の CI 認証は API token を使う。ブラウザ承認を要する `cf auth login` は CI では使わない。
Wrangler のログイン状態は引き継がず、Global API Key にも対応しない。
トークンは対象アカウントの Worker 配信に必要な権限（Workers Scripts: Edit）と対象を限定し、
期限・アカウント権限を運用者が確認する。現在は独自ドメイン／ゾーンの route を追加しない。
独自 route や新しい binding を将来追加する場合は、その操作に必要な権限を別途確認する。
`CLOUDFLARE_ACCOUNT_ID` を外部から指定する場合、Build Output に記録された ID と異なると失敗する。

認証トークンと OAuth の実行時 secrets は別物。
`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`SESSION_SIGNING_KEY` の準備、
callback URL と実 GitHub の往復確認は [auth/README.md](../auth/README.md) に従う。
値を git、PR、CI ログ、コマンド引数に書かない。`.env*` と `.dev.vars*` は例示ファイルを除き無視する。
この移行の検証では credentials の読取・設定・ログイン、リソース作成、本番デプロイを行わない。
dry-run とローカルテストの成功は、実トークンの有効性、リモート状態、本番 OAuth の成功を保証しない。
初回公開前の残作業は、運用者によるこれらの確認と PR のレビュー／マージ。
マージすると既存の `master` トリガーで公開されるため、本番の前提条件を先に揃える。

## Official references

2026-12-15 に以下の公式資料、npm メタデータ、固定版の CLI help を確認した。

- [インストール・対応環境・認証](https://developers.cloudflare.com/cf/get-started/)
- [Wrangler からの移行](https://developers.cloudflare.com/cf/wrangler/migrate/)
- [コマンドと設定の対応](https://developers.cloudflare.com/cf/wrangler/reference/)
- [ビルド・開発・prebuilt デプロイ](https://developers.cloudflare.com/cf/projects/)
- [CI と API token](https://developers.cloudflare.com/cf/ci/)
