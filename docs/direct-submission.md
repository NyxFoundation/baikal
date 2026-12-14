---
title: Direct submission contract
last_updated: 2026-12-15
tags:
  - architecture
  - security
  - submissions
---

# Direct submission contract

## 呼び出し元から決める境界

公開ブラウザーは `GET /api/programs/quic-encode-rv64` と提出一覧を読む。
CLI は GitHub Device Flow で本人確認し、GitHub token を一度だけ Mashu に交換する。
Worker は短期 Mashu credential のハッシュを保存する。GitHub token は保存しない。
CLI の `clone → setup → run → submit → status` が提出の唯一の経路で、fork/PR は不要。
ローカル run の値は参考値で、サーバーの accepted とは区別する。

| 呼び出し元 | APIとデータ |
| --- | --- |
| ブラウザー / CLI | GET `/api/programs/quic-encode-rv64`、`/api/submissions`、`/api/submissions/:id` |
| 再現者 | GET `/api/submissions/:id/artifact`。公開tar、SHA-256 ETag |
| CLI login / logout | POST `/api/auth/exchange` `{githubToken}`、`/api/auth/revoke`。Mashu bearerのみ保存 |
| CLI submit | POST `/api/submissions` `{artifact: base64, metadata: {note, model, harness}}`、`Idempotency-Key` |
| fetch / report | POST `/api/verifier/claim`、`/api/verifier/:id/result`。共有Secretで認証、両方にverifierDigest、結果にはlease/base/versionも必須 |

## 決定

既存 Cloudflare Worker に API を加え、D1 一つに credential・提出・成果物・Frontier を保存する。
成果物は非圧縮 POSIX tar、1ファイル、内容128 KiB以下、tar132 KiB以下。
圧縮形式は受け付けず、展開爆弾の経路そのものをなくす。tar-stream を両端で使用する。
D1 の2 MB行上限内に収まるため、MVPではR2・Queue・GitHub dispatch credentialを増やさない。
GitHub Actions が定期的に1件を lease し、独立ジョブで検証し、別ジョブで結果を報告する。

## 不変条件

- Program ID は `quic-encode-rv64` だけ。基準 commit は `00c87ca7b20c3a8e019c56171794669c3b223bd9`。
- 編集可能なパスは `programs/quic-encode-rv64/verifier/lean/Mashu/Quic/Submission.lean` だけ。
- verifier contract/version、基準commit、SHA-256、metricは各提出に固定する。
- `shared/verifier-contract.json` のdigestが旧manifestに加えScore.lean、modules.js、runner、Dockerfile、依存lock、workflowを含む全検証入力を識別する。
- DBのProgramにdigestとmanifest全体を不変保存し、提出行にもdigestを保存する。API・runner・callbackで一致を要求し、upgradeによる差替えを拒否する。
- 正確な動的RV64命令数を比較し、小さい値だけがFrontierを更新する。同点は既存を保持。
- 1/2/4/8 byteに各2ケース。既存基準26/38/60/99、合計446。実時間の改善を意味しない。
- `queued → running → accepted/rejected` のみ。期限切れleaseは新しいattemptとして再実行し、旧attemptの結果を拒否。
- 同じ所有者とidempotency keyの再送は同一内容なら同じID、異なる内容なら409。
- quota判定・insert・件数加算はSQLite triggerにより一つのtransaction。同時再送も件数を消費するのは一度だけ。
- 結果・Frontier昇格は同じD1 transaction。重複結果は同一digestのみ成功。
- 失敗と棄却は削除しない。公開note・model・harness・GitHub ID/login・hash・状態・スコアを記録する。
- modelとharnessは別々の必須項目。claimed scoreは不要で、検証器が独立に確定する。

## 信頼境界

絶対パス、親参照、追加ファイル、リンク、デバイス、PAX、長いヘッダーを拒否する。
受理前にtar全体・ファイルのSHA-256を計算する。CLIは履歴や任意の作業ファイルを含めない。
APIはストリーム読込上限、認証とIP/所有者の上限、全体の受付上限を持つ。
固定エラーだけを返し、例外・パス・SQLは公開しない。noteはplain textとして保存・表示する。

Leanは任意コードを実行できる。コンテナーのexit codeやstdoutだけで採択しない。
隔離したビルドが提案した値を信頼済みchallengeの命題へ埋め込み、Lean comparatorで
契約と正確なスコアを独立再検査する。提出のバイナリやoleanを報告ジョブで実行しない。
fetch/reportのみcallback credentialを持ち、verifyにはsecretも書込可能GITHUB_TOKENも渡さない。
検証コンテナーはnetwork無効、capabilityなし、CPU/memory/time/output/process制限を持つ。

## 画面の方向

既存の青と白、Mashuマーク、左寄せの大きな見出しを残す。ENERGY 3 / RHYTHM 2 / MOTION 1。
ホームでは唯一の実プログラムと446の検証済み基準を主役にする。詳細は規則→実行→提出の順。
共通header・tokens・状態表示を用い、ログインは補助操作にする。狭幅では表とCLIだけ局所スクロール。
新しい装飾画像は作らない。320/768/1440 px、200%拡大、keyboard、reduced motionを確認する。

## 一次資料

- [D1のbatch transaction](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [D1の行サイズ上限](https://developers.cloudflare.com/d1/platform/limits/)
- [GitHub Device Flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
- [敵対的Lean証明とcomparator](https://lean-lang.org/doc/reference/latest/ValidatingProofs/)

本番資源の作成、OAuth設定、Secret設定、デプロイはこの変更の実行範囲外。
ローカルmock検証と、運用者による将来の実GitHub確認を別々に記録する。
