---
title: Mashu ブランド復元の検証記録
last_updated: 2026-12-15
tags:
  - design
  - accessibility
  - testing
---

# Mashu ブランド復元の検証記録

基準は `00c87ca7b20c3a8e019c56171794669c3b223bd9`、変更前はPR #31を含む `3b8349a`。
ホームのheroと汎用「How it works」のHTMLは、基準コミットの該当ブロックとバイト単位で一致する。
点群の生成・投影・描画・90秒の回転は元の実装を復元した。

## 比較画像

同じ1440 × 1000のviewportで、比較撮影時はreduced motionを指定。回転・停止・再開は別に検証した。

| 指定コミット | PR #31後 | 今回の復元 |
| --- | --- | --- |
| ![指定コミットのホーム](evidence/brand-303/pre-pr31-home.png) | ![変更前のホーム](evidence/brand-303/before-home.png) | ![復元後のホーム](evidence/brand-303/after-home.png) |

[復元後の実プログラム](evidence/brand-303/after-program.png) / [320px・200%・長いログイン名](evidence/brand-303/mobile-zoom.png)

[Open Programs](evidence/brand-303/after-open-program.png) / [How it works](evidence/brand-303/after-platform.png) / [フッター](evidence/brand-303/after-footer.png)

## 指定コミットとの差分

- 旧8件の架空プログラム、図、仮の数値・用途説明・fixtureは戻さず、最初の実Open Program `quic-encode-rv64` だけを掲載。
- Lean証明契約、動的命令数の基準446、各幅26/38/60/99を掲載。実時間・電力・面積の改善を主張しない。
- 元のheaderにSign in、avatar、完全な `@login`、logoutと認証エラーを統合。詳細ページのJA/EN切替は維持し、ホームの英文コピーは原文を復元。
- 参加案内を直接CLI提出と実詳細URLへ接続し、footerのconcept stage表記を変更。
- 320px・200%で長い単語が折り返されるよう補正し、footerの巨大な文字をコンテナー内に収める。
- 元のSchibsted Grotesk・IBM Plex Monoを読み込むため、CSPにGoogle Fontsのstylesheetとfont配信元だけを追加。`default-src 'self'`、object禁止、base制限、frame禁止は維持。
- 詳細ページは現在のrun/submit/statusを維持し、同じ色・書体・header/footerを使用。`/program.html` の308、API、CLI、D1、検証契約、認証処理は変更しない。

## 検証

| 範囲 | 結果 |
| --- | --- |
| 通常テスト | 62件成功。hero文言、汎用セクション、実プログラム1件、旧8件の名前の不在、認証・提出状態を含む |
| 点群 | 回転、reduced motion切替、画面外・非表示タブの停止と再開、resize、二重loop防止、90秒の回転を確認 |
| レイアウト | 両ページ320／768／1440px、各幅100%／200%、39文字のGitHub loginでページ全体の横スクロールなし |
| コントラスト | 文字5.72〜14.67:1、青6.63〜7.20:1、操作の輪郭4.20〜4.56:1（通常の背景と淡青背景） |
| 認証 | loading、signed out、signed in、取得失敗、OAuth errorの5種類、再認証リンク、logout |
| 提出 | queued／running／accepted／rejected、空、受付準備中、API失敗、状態更新、CLIコマンドとコピー |
| キーボード | skip link、header、menuの開閉とEscape、本文リンク、詳細ページの操作とfocus表示 |
| Lean | 基準446、good/bad self-tests、clean checkoutでの再現が成功 |
| 直接CLI E2E | clone → setup → run → login → submit → 独立検証 → accepted 446、rejected、D1再起動後の保持、retryとlogoutが成功 |
| 配信 | typecheck、build、Build Output 5件、dry-run、ローカルworkerd preview 4件が成功 |
| 静的検査 | actionlint、git diff --check成功 |

ブラウザーテストは `npm run dev:mock` とOrcaの既存ページを使用する。
`ORCA_CLI_COMMAND` と `MASHU_BROWSER_PAGE` を設定し、`node tests/browser-regressions.mjs`、
`node tests/browser-participation.mjs` を順に実行する。
`MASHU_BROWSER_EVIDENCE` で画像とJSONの保存先を変更できる。
200%の確認はページ全体のCSS `zoom: 2` による拡大。Orcaではブラウザー本体のzoomショートカットを送信できず、その操作自体は未確認。
全実行ログ・比較元の静的ファイル・追加画像は作業環境の `/tmp/mashu-brand-evidence/` に保存。

Node.jsはTypeScript対応の公式24.22.2を使用。システム版は `process.features.typescript === false` のためcf buildに使えない。
実GitHub OAuth、本番D1・verifierの設定、実デプロイは今回の確認範囲外。画像の目視確認は自動レビューの承認を意味しない。
