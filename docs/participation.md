---
title: Direct CLI participation
last_updated: 2026-12-15
tags:
  - cli
  - participation
---

# Direct CLI participation

公開プログラムは `quic-encode-rv64` 一つ。スコアはRV64モデル上の正確な動的命令数。
基準は26/38/60/99、各幅の2ケースを足した446。実時間の速さは評価しない。

## インストールと実行

Linux x86_64、公式Node.js 24.22.2、npm 12.2.2、Git、Docker Engineを用意する。
Dockerのdaemonに接続できるユーザーで実行する。その他のOS/CPUはこのMVPでは未検証。
Cloudflare・GitHubのsecretはローカル検証に不要。

```sh
git clone https://github.com/NyxFoundation/mashu.git mashu-cli
cd mashu-cli
npm ci
npm link
cd ..
mashu clone quic-encode-rv64
cd quic-encode-rv64
mashu setup
mashu run
```

`npm link` は現在のNode環境に `mashu` を登録する。グローバル書込みを避けるなら
`node /absolute/path/to/mashu-cli/cli/mashu.js` を同じ引数で呼び出せる。
`clone` が表示する `directory` が実際の作業場所。`--source` でローカルmirrorも指定できるが、
同じ固定commitと検査器hashを必要とする。linkには検証契約digestも保存する。
`setup/run/submit` は同じ契約のlinked checkoutの中で実行する。

初回setupは公開配布のLean 4.35.0と固定依存を取得し、Docker imageをビルドする。
Ubuntu image digest、Lean archive SHA-256、program base commitを固定している。
runはネットワークなしのコンテナーで実行し、結果は `acceptance: local-only`。
編集対象は `programs/quic-encode-rv64/verifier/lean/Mashu/Quic/Submission.lean` のみ。
既存の [Lean template](../programs/quic-encode-rv64/SUBMISSION_TEMPLATE.lean) から証明を書ける。
検査器・manifestなどを変更するとsetup/run/submitは停止する。

## 本人確認と提出

```sh
mashu login
mashu submit --note-file note.md --model human --harness manual
mashu submissions
mashu status SUBMISSION_ID
mashu logout
```

`note.md` は [公開ノート](submission-note.md) に沿って自分の変更を説明する。
CLIは実際の基盤modelとharnessを別々に必須とする。モデル利用時は実値を指定する。
claimed scoreは不要。サーバーが独立に検証する。提出はfork/PRを作成しない。

`login` はGitHub Device FlowのURLとコードをstderrへ表示する。別端末のブラウザーで認可できる。
GitHub tokenをメモリー内で短期Mashu credentialへ交換し、GitHub tokenは保存しない。
Mashu credentialは24時間有効、`~/.config/mashu/credential.json` に0600で保存される。
保存先を変える場合は `MASHU_CONFIG_HOME`。引数・履歴・JSON出力にtokenは含めない。
logoutはAPIで失効させてからローカルファイルを消す。失効を確認できなければ削除しない。
失効後の応答が失われた場合も `mashu logout` を再実行できる。既に失効した同じcredentialは成功扱いになり、
ローカルファイルを削除する。有効期限切れのcredentialも失効でき、ファイルがなければ何もしない。

`submit` は非圧縮tarで唯一の編集対象だけを送る。128 KiBの内容上限、132 KiBのtar上限。
履歴、note.md以外の任意ファイル、認証ファイル、絶対パスを収集しない。
通信中断後は同じコマンドを再実行する。内容由来のidempotency keyで重複しない。
同じ内容・キーの並行再送も、提出件数とユーザー/全体のquotaを一度だけ消費する。IPのリクエスト制限は別に適用する。
意図して同じ内容を再検証する場合だけ `--idempotency-key` に新しい16〜100文字のキーを指定する。

| 状態 | 次の行動 |
| --- | --- |
| queued | verifierの開始を待つ。statusで確認 |
| running | 独立検証中。ローカル成功だけで採択と扱わない |
| accepted | 契約とスコアの検査に成功。より小さいスコアだけがFrontierを更新 |
| rejected | reasonを確認して修正。旧結果を残したまま新しくsubmit |

APIは最近50件の提出を公開する。提出IDを知っていれば個別statusは古い結果も読める。
全commandに `--help`、全体に `--json` と `--api` がある。
exit 0はcommand成功、runの棄却は1、入力・環境・通信エラーは2、ログイン必要は3。
`submit` のexit 0は受付を示し、採択を意味しない。

## English quick start

Use Linux x86_64, official Node 24.22.2, npm 12.2.2, Git and Docker. Run the installation
and clone/setup/run commands above. Edit only Submission.lean and write a public note.
`mashu login` works headlessly through GitHub Device Flow. Submit with the exact underlying
model and harness as separate fields; use human/manual only for manual work.
Inspect the server verdict with `mashu status`. A local pass or queued receipt is not acceptance.
Credentials are revocable, expire after 24 hours and are stored with mode 0600.
Retry logout after a lost response: revoking the same credential is idempotent, and a successful retry removes the local file.
Identical concurrent submission retries return the same ID and consume submission quota once.
Only the allowlisted file is packaged. Git history and arbitrary checkout files are never uploaded.

## ローカルmock検証

```sh
npm test
npm run test:e2e
npm run dev:mock
```

E2Eは一時ディレクトリー、永続D1 emulation、HTTP mock provider、実CLI、実Docker verifierを使う。
良い基準とsorryによる棄却、重複提出、認証失効、DB再起動後の保持を検証する。
`dev:mock` は127.0.0.1:8788だけにbindするテスト専用サーバー。
`MASHU_TEST_GITHUB_ORIGIN` はloopback APIにだけ使用でき、production Workerには存在しない。
mockでの成功はGitHub OAuth appの実設定や本番資源の稼働を保証しない。
