# Mashu 第一号公開 Research Program — `quic-encode-rv64`

> RV64 QUIC varint エンコーダの動的命令数を、機械検証された契約の下で改善する。

English version: [README.en.md](README.en.md)

## このプログラムは何を競うのか

パブリックな検証済みコーデック層 [NyxFoundation/codec-asm](https://github.com/NyxFoundation/codec-asm)（改訂 `9febc638a422db3fd3745a1824bc7df65858a56a`、Lean 4 v4.35.0、依存 [LeanAsm](https://github.com/NyxFoundation/LeanAsm) `f8be877a`・[Kraken](https://github.com/AeneasVerif/kraken) `58b530af` 固定）が、QUIC varint（RFC 9000 §16）エンコーダの RV64 命令列とその証明を提供する。この命令列が最初の基準（Frontier=446）であり、参加者は**同じ検証契約**を満たす別の命令列を提出して、動作命令数を減らすことを競う。

- 対象: `a0=value, a1=buffer, a2=capacity` の ABI で値（0 ≤ value < 2^62）を QUIC varint バイト列として書き出す関数。
- スコア: 小さいほど良い。単位は「実行された RV64 命令数」。

## 検証契約（開始時に固定、以後不変）

契約の本体は `verifier/lean/Mashu/Quic/Contract.lean` の `QuicProgramContract`。提出される命令列に対して、**すべての有効入力**（0 ≤ value < 2^62、capacity ≤ バッファ長、フレーム整合）について次を 1 つの Lean 定理で要求する。

1. fuel 128 以内で正常に停止し、返り先 pc に到達する。
2. ABI 結果が固定の実行可能仕様 `Spec.Codec.QuicVarint.encode` と一致（x10=状態 0/1/2、x11=書き出しバイト数、x12=0）。エラー時はメモリ変更なし。
3. メモリの内容が `patchBytes`（出力バイトの置換）と厳密に一致する。つまり出力バイト列そのものとその長さが固定仕様と一致し、出力スパン外と呼び出し側フレーム（外部リージョンの列）は変更されない。
4. RISC-V ABI の callee-saved レジスタ（x2, x8, x9, x18–x27）が保存される。
5. 実行トレースのすべてのストアのアドレス境界が `[base, base+出力長)` 内（メモリ安全性）。

提出物はこの**同一の固定文**を、それ自身の命令列について型として再主張しなければならない（`Mashu.Submission.contract`）。checker は固定モジュール `Mashu.Quic.Runner` 内の `acceptance` 定理で提出定理をそのまま型を合わせて検査するため、文を変えたり別の命令列に付け替えたりした提出物はビルドが通らない。加えて、次をすべて機械で拒否する。

- `sorry` 依存（`sorryAx`）— 衛生ゲートが名前を挙げて拒否（[テスト済み](tests/run.sh)）。
- 安全公理 3 種（`propext`, `Quot.sound`, `Classical.choice`）以外への依存 — 手で宣言した公理も `Lean.ofReduceBool`（`native_decide`）も拒否。
- 仕様・コーパス採点設定・pin の変更 — `verifier/manifest.sha256` と CI の差分ゲート。

仕様が本当に RFC 9000 §16 と一致していることは、機械に読めない推論ではなく、実行層の振る舞いコーパスを RFC の参考バイト列（§16/Appendix A.1 の復号規則から計算・照合済みの 0x00, 0x3f, 0x40 40, 0x7f ff, 0x80 00 40 00, 0xbf ff ff ff, 0xc0 00 00 00 40 00 00 00, 0xff×8 など）と照合して確認する。仕様が変わればこの照合が失敗する。

## 指標（決定的・正確・等重み）

スコアリングコーパスは固定の 8 ベクトル: 幅クラス 1/2/4/8 バイトごとに、クラス境界の最小値と最大値（`0` と `63`、`64` と `16383`、`16384` と `1073741823`、`1073741824` と `4611686018427387903`）。各クラスに 2 実行ずつ＝等重み。実行は execution layer（`runUntil`、コード配置 `0x10000`、書き込み可能 32 バイトバッファ `0x20000`、読み出し専用の外部リージョン `0x21000`）で行い、**実行された RV64 命令数を正確に数える**。合計がスコア。

- Baseline: 26 / 26 / 38 / 38 / 60 / 60 / 99 / 99
- 幅別: 1 バイト 52、2 バイト 76、4 バイト 120、8 バイト 198
- **Frontier = 446**（静的命令数 47、ストリーム hex は `Metric.lean` にピン留め）

数値は毎回の検証実行が pinned 値と再照合するので、環境が変わっても再現が壊れない。誤りの可能性（実装バグ等）があれば pinned 照合が失敗する。

**Wall time の改善は主張しない。** 機械は LeanAsm の RV64IM 実行模型（命令 1 本を 1 ステップとする意味論）であり、実チップのタイミング・パイプライン・キャッシュは管轄外。スコアはこの模型上の動的命令数のみを意味する。

## 再現コマンド（1 つ）

前提: bash、git、curl、[elan](https://elan.lean-lang.org)（Lean ツールチェーンマネージャ）。認証情報・アカウント・トークンは不要。すべての依存は固定 revision で匿名取得できる（codec-asm・LeanAsm・Kraken、および Lean 4.35.0 ツールチェーン。取得の匿名性は `credential.helper=` を無効化した clone で確認済み）。

```sh
programs/quic-encode-rv64/verify.sh
```

初回はツールチェーン取得（約1分）と依存ビルド（数分〜）で 10〜20 分、以後は差分ビルド。成功時の最終行は `verified: contract accepted, metric reproduced`。

## 参加方法（fork → 編集 → 検証 → PR）

1. このリポジトリを fork する。
2. `programs/quic-encode-rv64/verifier/lean/Mashu/Quic/Submission.lean` を、ルートのコピー可能テンプレート [SUBMISSION_TEMPLATE.lean](SUBMISSION_TEMPLATE.lean) を基に書き換える。提出者が所有してよいのはこの 1 ファイルだけ。`Mashu.Submission.Candidate` に命令列を、`Mashu.Submission.contract` に（自分の命令列に対する）固定契約定理を置く。
3. 検証: `verify.sh --candidate 自分のファイル.lean`（作業ツリーは自動で元に戻る）。繰り返し編集→検証する間はランナーの増分ビルドが使える。
4. 上記検証が通れば、変更をコミットし、このリポジトリへ通常の PR（1 プログラム 1 PR 推奨）。PR は `pull_request`（非特権）の CI で検証される。CI は secrets を一切使わない。trusted 採点入力（`Contract.lean`・`Metric.lean`・`Runner.lean`・`lakefile.toml`・`lean-toolchain`・`manifest.sha256`・テスト・テンプレート・`verify.sh`）への変更は CI が `grading-inputs-changed` と表示し、マージ判定は人間のレビューだけが行う。

審査（すべて機械判定＋人間レビュー）:

| 手順 | 何を確認するか |
| --- | --- |
| 型照合 (`acceptance`) | 提出定理が固定文そのものか。文や対象命令列のすり替えを拒否 |
| 公理衛生 | `sorryAx`・未許可公理への依存を拒否 |
| 振る舞いコーパス | RFC 参考バイト・容量境界・エラーパス・フレーム領域の不変性を確認 |
| 採点実行 | 8 ベクトルの動的命令数を再計算し、per-width/合計を出力 |
| baseline pin | 提出列が pinned baseline と一致する場合のみ、pinned スコアと照合 |

改善が検証されると Frontiers を更新する。失敗・反証・再現失敗も歓迎する（レポートは PR または Issues に記録）。検証契約に欠陥が見つかった場合、このプログラムは凍結し、後継プログラムが開かれる。過去の結果は削除されない。

## Baseline の証明範囲（正直な記載）

- 上流の `quic_encode_runUntil` は、上記 1–5 の固定契約と同じ内容を baseline 命令列について Lean カーネルが検証済み。依存公理は安全 3 種のみ。
- 基準の達成はこの固定契約のインスタンスとして再主張される（`baseline_contract`）。
- 本プログラムが検証するのは**機械模型上の命令数と契約の充足**であり、実プロセッサでの性能・消費電力・面積は一切主張しない。

## 既知の限界

- 採点はシミュレーション（ fuel 128・固定メモリ配置 0x10000/0x20000/0x21000）上の値。提出命令列がより大きなコード画像を要求すると、配置が画像と重なり機械が `invalidProgram` を返して不採用になる（契約の前提として明示）。
- `manifest.sha256` はこのリポジトリ内のアンカーであり、単体では署名された信頼点ではない。trusted ファイルの改変は CI 差分ゲートで検出し、マージ判断は人間が行う。リモート署名検証・公開 W3C 証跡などは将来の課題。
- 提出物の「証明の質」（簡潔さ・自動化の程度）は採点しない。判定対象は契約成立と命令数のみ。
