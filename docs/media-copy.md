---
title: Mashu の公開検証・メディア文言の検証記録
last_updated: 2026-12-15
tags:
  - design
  - accessibility
  - i18n
  - testing
---

# Mashu の公開検証・メディア文言の検証記録

item 307。基準は PR #32 マージ後の `d7d60e31fa825f5f1baae6a8550f040b2f2e67fd`。
一般読者が重要な研究の問い・証拠・検証状況・未解決点を追い、同じページから参加できるように、承認済みの日英文言を反映した。

## 変更範囲

- ホームのhero、公開プログラム紹介、QUICカード、検証過程の説明を日英で更新。既存の `data-en` 方式で周辺の案内も翻訳し、本文の言語指定を選択言語から継承する。
- heroの「検証を読む」は公開プログラムへ、「研究に参加する」は既存の参加案内へ移動する。認証なしで閲覧・手元での検証ができ、直接CLI提出への案内も維持する。
- 「証拠と提出結果」は実プログラム、「最新の更新」は開発履歴、「未解決の問い」は既存の議論へ接続する。記事・更新日・証拠・プログラムは新作していない。
- 固定値446は「検証済み基準」のまま。詳細ページの動的なFrontierのラベルを「現在の到達点」に変更した。
- 青と白の構図・点群Canvas・既存の節を維持し、長い見出しの大きさと折り返しを調整した。全HTMLのタイトルは `Mashu`。
- ルート `AGENTS.md` に、公開検証プラットフォームとメディアの両面、一般読者への説明、出典・証明・参加導線の保持を明記した。

## 日英の画面

Orca実ブラウザー、1440 × 1000。撮影はreduced motion、通常の回転・停止・再開は別に確認する。

| 日本語 | English |
| --- | --- |
| ![日本語ホーム](evidence/media-307/home-ja-desktop.png) | ![英語ホーム](evidence/media-307/home-en-desktop.png) |
| ![日本語の公開プログラム](evidence/media-307/programs-ja.png) | ![英語の公開プログラム](evidence/media-307/programs-en.png) |
| ![日本語の検証過程](evidence/media-307/media-ja.png) | ![英語の検証過程](evidence/media-307/media-en.png) |

320px: [日本語](evidence/media-307/home-ja-mobile.png) / [English](evidence/media-307/home-en-mobile.png)。
日英それぞれ320・768・1440px、100%・200%の12条件で、本文・見出し・CTAの表示とページ全体の横スクロール不在を確認した。
200%はCSS `zoom: 2`。ブラウザー本体のzoom操作は未確認。

## 検証と再現

| 検証 | 結果 |
| --- | --- |
| 通常テスト | 92件成功。承認文言、実在する導線、基準とFrontierの区別、タイトル、既存の認証・提出・言語保持を含む |
| Node計測範囲 | lines 91.50%、branches 84.12%、functions 85.62%。実ブラウザーの検査は別集計 |
| 型・ビルド・配信 | typecheck、build、Build Output 6件、dry-run、実workerd配信5件が成功 |
| 実workerdの画面 | 両ページ・両言語の4条件で文言・タイトル・390pxタッチ表示・未設定認証からの言語保持を確認。Canvasの停止・回転再開も成功 |
| 言語と既存フロー | 言語83項目、既存レイアウト22条件が成功。提出4状態・空・エラー・準備中、CLIコマンドのコピー、キーボードのフォーカス表示、メニューのEscape、点群の停止・再開も成功 |
| コントラスト | 通常背景・淡青背景で文字5.72〜14.67:1、青6.63〜7.20:1、操作輪郭4.20〜4.56:1 |
| Lean | 基準446、正常・異常候補、改ざん検知、クリーンcloneでの再現が成功 |
| 直接CLI | clone → setup → run → login → submit → 独立検証、accepted 446、rejected、再試行、D1再起動後の保持、logoutが成功 |
| 静的検査 | actionlint、git diff --check成功 |

通常の手順は [deployment](deployment.md)。ブラウザーは `npm run dev:mock` とOrcaのページを使う。
`ORCA_CLI_COMMAND`、`MASHU_BROWSER_PAGE` を指定し、以下を同じページで順に実行する。
`MASHU_BROWSER_ORIGIN` で接続先、`MASHU_BROWSER_EVIDENCE` で記録先を指定できる。

```sh
node tests/browser-home-copy.mjs
node tests/browser-language.mjs
node tests/browser-regressions.mjs
node tests/browser-participation.mjs
```

`browser-home-copy` は表示文言・言語継承・二つのCTAのキーボード移動・再読込・切替・折り返しを検査する。
`browser-language` は認証往復・通常遷移・旧URL・不正入力でも、ホームの承認文言と選択言語が保たれることを検査する。
Leanのクリーン再現ではローカル環境の `ELAN_HOME` エラーを、インストール済みelanの場所を明示して解消した。検証器自体は変更していない。

## 公開・レビューの境界

Previewは本番から分離し、ASSETSと `SUBMISSIONS_ENABLED=0` だけを持たせる。D1、OAuth secrets、verifier credentialsは接続しない。
実GitHub認可・本番D1・本番verifierは検証範囲外。認証成功はmock-provider、Previewでは未設定時の言語保持を確認する。
本番deploy・merge・リソース設定変更は行わない。公開URL、固定head、CI結果、レビュー担当ごとの状態・未レビュー範囲はPRの納品記録に記載する。
画像の目視確認や自己検証は、レビューパネルによる承認を意味しない。
