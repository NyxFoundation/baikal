# Mashu Web UI

公開ページは `/` と `/programs/quic-encode-rv64`。唯一の実プログラムを表示する。
旧 `/program.html` はWorkerが308で新URLへ転送する。

`site.js` の共通header/footer・認証状態・JA/EN切替と、`tokens.css` / `site.css` を共有する。
青と白、大きな左寄せ見出し、基準446の編集的な構成を維持する。
ENERGY 3 / RHYTHM 2 / MOTION 1。画像は既存Mashuマークのみ。
フォームや提出状況は静かな組版にし、モデルの命令数と実機性能を混同しない。

`npm run build && npm run preview` は実Workerと静的アセットをローカルで配信する。
`npm run dev:mock` は認証・D1・提出状態を確認するテスト専用サーバー。
`tests/local-server.mjs` とmock用routeはproduction bundleに含まれない。

320/768/1440 px、200%拡大、キーボード、focus、reduced motionを確認する。
状態表示はloading/error/signed-in、queued/running/accepted/rejectedを区別し、次の操作を示す。
本番資源が未設定の場合は受付準備中と表示する。架空の提出やスコアは表示しない。
[参加方法](../docs/participation.md) / [運用](../docs/submission-operations.md)。
