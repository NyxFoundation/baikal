---
title: Submission operations
last_updated: 2026-12-15
tags:
  - operations
  - security
  - cloudflare
---

# Submission operations

このPRは本番資源・repository設定・OAuth設定・runtime Secretを変更せず、デプロイもしない。
次の準備は運用者がレビュー後に実施する。設定がない既存deployでは閲覧と規則を公開したまま、
APIは `submissions_not_configured`、UIは受付準備中と表示する。

## 必要な資源と設定

| 対象 | 設定 |
| --- | --- |
| Cloudflare D1 | 専用database一つ。`migrations/` の0001〜0003を順番に適用 |
| build環境 | `MASHU_D1_ID` に作成済みdatabase UUID。`MASHU_SUBMISSIONS_ENABLED=1` で受付開始 |
| Worker | 既存 `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `SESSION_SIGNING_KEY` |
| Worker runtime Secret | `VERIFIER_KEY`。ランダム32byte以上、報告専用 |
| GitHub Actions Secret | 同じ値を `MASHU_VERIFIER_KEY` に設定 |
| GitHub Actions Variables | `MASHU_API_ORIGIN`、`MASHU_D1_ID`、準備完了時のみ `MASHU_SUBMISSIONS_ENABLED=1` |
| GitHub OAuth app | Device Flowを有効化。callback URLは既存 `/auth/callback` を維持 |

追加OAuth scopeは要求しない。GitHub repository write権限やfork作成は不要。
R2、Queue、WorkerからActionsをdispatchするGitHub credentialは不要。
D1は成果物と状態を同じtransactionで保存する。tarは最大132 KiBで、D1の2 MB行上限内。
公開成果物は提出行にbase64で保存する。sha256をAPIとverifierの両端で検査する。

## 適用手順（運用者用、今回未実行）

`cf@1.1.0` のhelpで確認したコマンド。IDやsecretの実値は文書・ログに残さない。
Cloudflare consoleで専用D1を作成し、そのUUIDを `MASHU_D1_ID` に設定する。

```sh
npx cf d1 migrations apply "$MASHU_D1_ID" --dir migrations --dry-run
npx cf d1 migrations apply "$MASHU_D1_ID" --dir migrations
npm run build
npm run deploy:dry-run
```

本番のSecret設定はCloudflare/GitHubのSecret入力画面を用いる。値をargvへ書かない。
buildのD1 UUIDは公開identifierでsecretではない。`deploy.yml` のbuildにも同じVariableを渡す。
bindingがないまま `--no-provision` でdeployすると自動作成はされない。
検証済みoutputの公開は既存のmaster限定workflowで行う。公開前にmigrationとSecretを揃える。
Actionsの有効化は最後に行い、`Direct submission verifier` のmaster手動実行で接続を確認する。

`0003_verifier_contract.sql` は、識別情報のない旧提出が一件でもあればCHECK制約で停止する。
既存結果へ新しいdigestを推測で付与しない。該当する場合は公開前のmigrationを中止し、旧DBと旧版での履歴を保持する。
旧プログラムをfreezeし、別途レビューした後継プログラムで再開する。guardを削除して移行を強行しない。
本PRは未公開MVPの空DBへの導入を対象とし、旧データの削除・書換えや自動backfillは行わない。

## 検証契約の固定とupgrade

`shared/verifier-contract.json` は、固定program base、旧Lean検査器・metric・manifest・依存pin、
`Score.lean`、`modules.js`、`local.js`、`bridge.js`、identity/job検査、Dockerfileのimage/Lean SHA、
共有validation、bridgeがimportするCLI通信helper、Node/npm依存lock、検証workflowのSHA-256を列挙し、全体のdigestを持つ。
全検証入力は `npm run check:verifier` とbuild時に検査し、runnerも実行前に実ファイルを照合する。

Program行のdigest/manifest/versionはDB triggerで変更禁止。各提出のdigestも変更禁止。
claim時のrunner digest、保存された提出digest、callback digestが同一でなければ409となる。
新しい実装で同じprogramのlockを作り直しても、既存DBとの不一致により受付・claim・結果反映が停止する。
証明・採点入力を変更するupgradeは、既存programを書き換えず後継programを作る。
`scripts/lock-verifier.mjs --write` はこの未公開契約の初期作成用で、稼働中Programの更新手順ではない。
契約JSONは公開program APIにも含め、再現者が保存されたmanifestを確認できる。

## 結果の信頼境界

fetchジョブだけがqueueをclaimする。verifyはcallback Secretを受け取らず、候補を実行する
Dockerにはネットワーク、hostの書込mount、Docker socket、Actions環境、GitHub tokenを渡さない。
reportは新しいrunnerで実行し、固定の検証bridgeがJSONを検査して認証付きで結果を送る。
workflow全体の権限は空、checkoutに限りcontents:read、credential永続化はfalse。
候補がActionsのcommand fileやartifact upload credentialへ到達する経路を設けない。

各コンテナーは非root、read-only rootfs、capabilityなし、no-new-privileges、networkなし。
CPU 2、memory/swap 6 GiB、process 128、open files 256、1ファイル256 MiB、tmpfs 1 GiB、
実行15分、ログ1 MiB、proof export256 MiBで制限する。外側workflowは90分、leaseは2時間。
コンテナー停止時に背景processも終了する。システムのDocker/Linux kernelは信頼基盤に含まれる。

Leanの出力とexit codeはスコアの提案として扱う。その値を固定challengeの命題へ埋め込み、
元契約・8ケースの正確なcount・固定behavior corpusを再検査する。
候補oleanは隔離環境でNDJSONへ変換し、別コンテナーでchallengeと比較する。
既存Leanコードのchecker/manifest/metric/pinsは変更しない。

Lean 4.35.0の `comparator`、標準kernel、`leanchecker-paranoid`、`con-leche --verified`、
`con-ron --verified` を固定して全ての成功を要求する。`--paranoid` 全セットは既存基準に対して
lean4leanがdeep recursion、nanodaがstack overflowになったため使用しない。
これは実行時fallbackではなく、検証対象と検査器の固定契約。追加カーネル全件の承認とは称さない。
`--inadvisably-no-sandbox` はDockerで既に隔離された、exportだけを読む比較processに限る。
候補buildとexportは別コンテナーで終了しており、比較processは候補oleanをloadしない。

## 保存・再送・運用制限

Mashu credentialはhashのみ、24時間、logoutで失効。GitHub tokenはapp所属とscopeを確認後に破棄。
IP当たり60 mutation/hour、GitHub ID当たり10 submission/day、全体100/dayをD1で制限する。
受付数の上限により検証費用・保存量を制限する。D1使用量・queue遅延を運用者が監視する。
公開読み取りは50件固定。大規模公開前にはCloudflareのedge rate ruleも設定する。
web OAuthの既存入口の濫用防止はedge rate ruleで補い、実運用前に確認する。

同じidempotency keyで内容が違えば409。同一結果の再送は成功、異なる結果や古いleaseは409。
quota検査・insert・加算は同一transaction。既存キーの再送と受付拒否は提出quotaを増やさない。
revokeは提示されたbearerのhashだけを対象にし、失効済み・期限切れでも再実行できる。未知のtokenは401。
scoreは1〜128の8整数の合計。小さい値だけtransactionでFrontierを更新し、同点は保持する。
過去の棄却・失敗を削除しない。期限切れattemptも履歴に残して新しいleaseで再開し、3回で棄却する。
受付を止める場合は `MASHU_SUBMISSIONS_ENABLED=0` で再build・公開する。D1 bindingは保持し、過去の履歴とFrontierを公開し続ける。失効APIと検証結果報告も利用できる。

## 将来のlive確認（mockとは別）

1. 運用者がDevice Flowを有効にした後、別端末から `mashu login`。要求scopeが空であることを確認。
2. 成功・拒否・期限切れ・slow_down・logout後の再利用拒否を確認。
3. 既存基準を直接submitし、queued→running→acceptedと446を確認。Frontierは同点なので保持。
4. 不完全な証明をsubmitし、rejectedが残り、Frontierが変わらないことを確認。
5. report再送とlease期限切れをステージングで確認。liveチェック結果を日時付きで記録する。

今回のローカル成功はこれらの本番確認を代替しない。
