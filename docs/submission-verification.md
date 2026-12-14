---
title: Direct submission verification
last_updated: 2026-12-15
tags:
  - verification
  - accessibility
  - security
---

# Direct submission verification

2026-12-15、Linux x86_64、公式Node 24.22.2、npm 12.2.2、Dockerで確認した。
実GitHubのDevice Flow、本番D1、OAuth設定、Secret、デプロイは今回の確認範囲外。

## 自動検証

| 確認 | 結果と範囲 |
| --- | --- |
| `npm test` | 40件成功。アーカイブ、サイズ、metadata、metric、D1遷移、失効、再送、期限切れlease、レート制限、web/device auth |
| unit coverage | 読込対象moduleでline 91.53%、branch 83.37%、function 85.44%。Docker内の実行、CLI subprocess、DOMはこの割合に含まない（local.jsの拒否入口のみ含む） |
| `npm run test:e2e` | 実CLI→mock Device Flow→clone/setup/run→提出→永続D1→実Docker検証→認証結果→status/Frontier成功 |
| E2Eの棄却と再送 | sorry証明棄却、同一提出/結果の再送、immutable改変拒否、checkout外の実行拒否、logout、DB再起動後の保持 |
| 元のLean検証 | 基準446、good/bad fixture 7件、clean checkout再現が成功。元のchecker/manifest/workflowは変更なし。ローカルclean checkoutでは `ELAN_HOME=~/.elan` を明示 |
| `npm run typecheck` / build | 成功。固定cfによるproduction bundle生成 |
| `npm run test:build` | 5件成功。実production bundleをworkerdで実行し、tar→D1→成果物取得も確認 |
| `npm run test:preview` | 4件成功。静的配信、308転送、404、未設定時のauth/API |
| deploy dry-run / actionlint | 成功。upload・自動provisionなし。workflow構文検査成功 |
| D1 migration | 架空UUID・`--local`・一時persist先だけで適用成功 |

E2Eの受付成功は基準の再現であり、改善の主張ではない。最終ローカルrunの記録:
accepted `1abf041b-60e1-4cda-88e4-85e4c4bad078`（446）、
rejected `53d1673b-f791-4df2-83d0-bbb9a9a3512d`。
これらは一時DB内のテストIDで、本番の提出ではない。

## 実ブラウザー

Orcaの実ブラウザーで `/` と `/programs/quic-encode-rv64` を320/768/1440 pxで確認。
両ページを200%拡大し、ページ全体の横overflowがないことを確認した。
ヘッダーのloading/signed-out/signed-in/errorと、queued/running/accepted/rejectedを各幅で確認。
状態fixtureには「表示テスト用fixture」と明示し、production bundleには含めない。

- Sign inのnextは同じprogramの `#submit`。mock web login後の復帰とlogoutを実クリックで確認。
- 実行/提出のcopy、JA/EN切替、Refresh、skip link、Tab順を確認。focus-visibleは3px。
- reduced-motionを実際に有効化し、media query一致を確認。常時animationなし。
- 本文/補助文/青の最小contrastは6.34:1、control輪郭は4.25:1。白と薄青の両背景で測定。
- CLIコードだけ局所スクロール。狭幅では1列、広幅では見出しと説明を分けた構図。

証跡は作業環境の `/tmp/mashu-review-evidence/` に保存した。
`home-{320,768,1440,zoom200}.png`、`program-{320,768,1440,zoom200}.png`、
`state-{out-queued,in-running,in-accepted,error-rejected}-{320,768,1440}.png`、
`auth-loading-320.png`、`keyboard-focus.png`、`states.json`、`interactions.json`。
代表画像はPRにも添付する。長いページ全体の合成画像ではなく実viewportを撮影した。

## antislop確認

| 観点 | 確認 |
| --- | --- |
| Core | 実課題一つと検証済み446だけを提示。架空の件数・推薦・実績なし。余分な画像・旧サンプル・暗色CSSを削除 |
| UI | 青/白の既存identity、共通header/tokens、主操作は課題理解と検証。カード列・gradient・glowなし |
| Human | 次の操作を各状態に明記。local成功と採択を区別。正確なmodel/harnessと公開noteを要求 |
| Responsive | 3幅と200%拡大、keyboard、focus、contrast、reduced motionを実測。画像寸法と認証領域を予約 |

新しい装飾assetやfont依存は追加していない。ENERGY 3 / RHYTHM 2 / MOTION 1。
light固定はMashuの青/白identityを維持する今回のproduct contractによる。

## 証明範囲と残る運用作業

元契約と固定RV64モデル、8採点ケース、behavior corpus、許可公理を検査する。
実機性能・経験的妥当性や、全ての外部Lean kernelによる検査を主張しない。
固定した4検査器と隔離境界は [運用手順](submission-operations.md) を参照。
本番資源作成、Device Flow有効化、Secret設定、live OAuth往復、初回verifier接続は運用者が行う。
パネルreviewの各status・未検査範囲・finding dispositionはPR本文へ記載する。

## 凍結headのレビュー指摘に対する回帰確認

- 同一owner/key/bodyを15件並行送信し全件202、提出1行、owner/global quota各1。応答喪失後の再送も同じID。
- 別キー15件では10件202/5件429でquotaは10。全体上限とwindow期限切れも確認。異なる内容の同じキーは409。
- revoke応答を失わせ、失効後・有効期限切れ後にCLI logoutを再実行。credential削除と、削除後のno-opを確認。未知のtokenは401。
- home/detailでprovider/denied/state/unknown/空のauth_errorに可視のrole=alertと再試行リンクを確認。URLから該当paramだけ除去。
- 39文字loginのavatar・全identity文字列・logoutが320/768/1440と320/768の200%拡大で画面内に収まり、logoutは44px以上。
- Program/提出digestのDB変更禁止、claim/resultのdigest不一致、runnerの全入力改変、未識別の旧提出があるmigrationを拒否。

ブラウザー回帰は `tests/browser-regressions.mjs` に保存した。`npm run dev:mock` とOrcaの既存browser pageを用意し、
`ORCA_CLI_COMMAND` と `MASHU_BROWSER_PAGE` を指定して `node tests/browser-regressions.mjs` を実行する。
localhostの別portは `MASHU_BROWSER_ORIGIN`、証跡先は `MASHU_BROWSER_EVIDENCE` で指定できる。
`regressions.json`、`{home,program}-auth-error-*.png`、`{home,program}-max-login-*-zoom*.png` に結果を保存する。
