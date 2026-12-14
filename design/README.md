# Mashu Web UI

公開ページは `/` と `/programs/quic-encode-rv64`。唯一の実プログラムを表示する。
旧 `/program.html` はWorkerが308で新URLへ転送する。

ホームは `00c87ca7b20c3a8e019c56171794669c3b223bd9` のブランドを基準にする。
「Accelerate science.」、汎用の研究・参加案内、青と白、Schibsted Grotesk、点群キャンバス、セクションの余白とフッターを保持する。
旧8件の架空プログラムは復元せず、最初の実プログラム1件と検証済み基準446を掲載する。
`landing.css` / `landing.js` が元の構成と動きを、`tokens.css` が両ページの共通色・書体を持つ。
両ページのheader/footerを揃え、`site.js` が認証と提出状態、詳細ページのJA/EN切替を担当する。
`site.css` は認証・実プログラム紹介・詳細ページの追加スタイル。
ENERGY 3 / RHYTHM 3 / MOTION 2。点群はreduced motion・画面外・非表示タブで停止する。
フォームや提出状況は静かな組版にし、モデルの命令数と実機性能を混同しない。

`npm run build && npm run preview` は実Workerと静的アセットをローカルで配信する。
`npm run dev:mock` は認証・D1・提出状態を確認するテスト専用サーバー。
`tests/local-server.mjs` とmock用routeはproduction bundleに含まれない。

320/768/1440 px、200%拡大、キーボード、focus、reduced motionを確認する。
状態表示はloading/error/signed-in、queued/running/accepted/rejectedを区別し、次の操作を示す。
本番資源が未設定の場合は受付準備中と表示する。架空の提出やスコアは表示しない。
[参加方法](../docs/participation.md) / [運用](../docs/submission-operations.md)。
