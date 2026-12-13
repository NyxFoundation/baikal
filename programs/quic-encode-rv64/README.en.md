# Mashu's first public Research Program — `quic-encode-rv64`

> Shrink the dynamic RV64 instruction count of the QUIC varint encoder under a machine-checked contract.

Japanese version: [README.md](README.md)

## What this program races

The public verified codec layer [NyxFoundation/codec-asm](https://github.com/NyxFoundation/codec-asm) (pinned at rev `9febc638a422db3fd3745a1824bc7df65858a56a`, Lean 4 v4.35.0, with [LeanAsm](https://github.com/NyxFoundation/LeanAsm) `f8be877a` and [Kraken](https://github.com/AeneasVerif/kraken) `58b530af` frozen) ships an RV64 instruction stream for the QUIC varint encoder (RFC 9000 §16) together with its full correctness proof. That stream is the first baseline (Frontier = 446). Participants submit a *different* instruction stream that satisfies the same verification contract and beat it on dynamic instruction count.

- Target: a function with ABI `a0=value, a1=buffer, a2=capacity` that writes the QUIC varint bytes of `value` (0 ≤ value < 2^62).
- Score: lower is better; one unit is one executed RV64 instruction.

## Verification contract (fixed at start, immutable)

The contract body is `QuicProgramContract` in `verifier/lean/Mashu/Quic/Contract.lean`. For the submitted stream it demands, as a single Lean theorem over **all valid inputs** (0 ≤ value < 2^62, capacity ≤ buffer length, coherent frame):

1. Clean halt within fuel 128, reaching the return-address pc.
2. ABI result equal to the pinned executable spec `Spec.Codec.QuicVarint.encode` (x10 = status 0/1/2, x11 = byte count written, x12 = 0); on error no memory change.
3. Memory exactly `patchBytes` (the spec's output bytes), i.e. the output byte sequence and length are exactly the spec's, everything outside the output span and the caller-owned frame regions unchanged.
4. RISC-V callee-saved registers (x2, x8, x9, x18–x27) preserved.
5. Every store's address bound inside `[base, base + output length)` (memory safety).

A submission must restate this *same fixed statement* for its own stream (`Mashu.Submission.contract`). The checker enforces the type with the `acceptance` theorem in the fixed module `Mashu.Quic.Runner`; reworded statements or proof streams attached to a different program fail the build. Rejections are mechanical:

- `sorry` dependencies (`sorryAx`) — rejected by the hygiene gate by name ([tested](tests/run.sh)).
- Any axiom outside the safe kernel set (`propext`, `Quot.sound`, `Classical.choice`) — hand-declared axioms and `Lean.ofReduceBool` (`native_decide`) included.
- Changes to the spec, corpus, pins — caught by `verifier/manifest.sha256` and the CI diff gate.

That the spec really matches RFC 9000 §16 is checked by running the machine over a behavior corpus and comparing against the RFC's reference bytes (computed and cross-checked from the §16 / Appendix A.1 decode rule: 0x00, 0x3f, 0x40 40, 0x7f ff, 0x80 00 40 00, 0xbf ff ff ff, 0xc0 00 00 00 40 00 00 00, 0xff×8 …). A changed spec fails this comparison.

## The metric (deterministic, exact, equal weight)

The fixed scoring corpus is 8 vectors: per width class 1/2/4/8 bytes, the class-boundary minimum and maximum (`0` and `63`, `64` and `16383`, `16384` and `1073741823`, `1073741824` and `4611686018427387903`). Two runs per class = equal weight. Runs use the execution layer (`runUntil`; code at `0x10000`, a writable 32-byte buffer at `0x20000`, a protected read-only region at `0x21000`) and count **executed RV64 instructions exactly**. The sum is the score.

- Baseline: 26 / 26 / 38 / 38 / 60 / 60 / 99 / 99
- Per width: 1-byte 52, 2-byte 76, 4-byte 120, 8-byte 198
- **Frontier = 446** (static size 47; the stream hex is pinned in `Metric.lean`)

Every verification run re-checks the pinned numbers, so reproduction does not drift silently. If the evaluator disagreed with a pin, the run fails.

**No wall-time claims.** The machine is the LeanAsm RV64IM execution model (one instruction per step); real-chip timing, pipelines and caches are out of scope. Scores mean dynamic instruction count on this model only.

## Reproduce with one command

Prerequisites: bash, git, curl and [elan](https://elan.lean-lang.org) (Lean's toolchain manager). No accounts, tokens or secrets. Every dependency is fetchable anonymously at pinned revisions (codec-asm, LeanAsm, Kraken, and the Lean 4.35.0 toolchain; anonymity verified by clones with `credential.helper=` disabled).

```sh
programs/quic-encode-rv64/verify.sh
```

First run takes ~10–20 minutes (toolchain download + dependency build); later runs are incremental. The final line on success is `verified: contract accepted, metric reproduced`.

## How to participate (fork → edit → verify → PR)

1. Fork this repository.
2. Rewrite `programs/quic-encode-rv64/verifier/lean/Mashu/Quic/Submission.lean` starting from the copyable template [SUBMISSION_TEMPLATE.lean](SUBMISSION_TEMPLATE.lean). This is the only file a submitter owns: `Mashu.Submission.Candidate` holds the stream, `Mashu.Submission.contract` the fixed contract theorem for that stream.
3. Verify: `verify.sh --candidate your-file.lean` (the working tree is restored afterwards).
4. Commit and open a normal PR. CI runs on unprivileged `pull_request` events and uses no secrets. Any change to trusted grading inputs (`Contract.lean`, `Metric.lean`, `Runner.lean`, `lakefile.toml`, `lean-toolchain`, `manifest.sha256`, tests, template, `verify.sh`) is surfaced by CI as `grading-inputs-changed`; only human review can merge such a PR.

Review steps, all mechanical plus human review:

| Step | What it checks |
| --- | --- |
| Type match (`acceptance`) | The theorem states the fixed contract about the candidate it defines |
| Axiom hygiene | No `sorryAx`, no outside axiom |
| Behavior corpus | RFC reference bytes, capacity boundaries, error paths, frame region |
| Score run | Recomputes the 8 dynamic counts, prints per-width and total |
| Baseline pin | Only when the stream equals the pinned baseline: pins must match |

Verified improvements update the Frontier. Failures, refutations and reproduction failures are welcome and recorded in PRs or Issues. If the verification contract itself is found defective, this program freezes and a successor opens; past results are never deleted.

## What the baseline proof covers (honest statement)

- The upstream `quic_encode_runUntil` theorem is kernel-checked for the baseline stream and states exactly items 1–5 above; its axiom dependency set is the three safe kernel axioms.
- The baseline's status is restated as an instance of this fixed contract (`baseline_contract`).
- The program verifies the contract and the instruction count on the machine model. It claims nothing about real-processor performance, power or area.

## Known limitations

- Grading happens in simulation (fuel 128, fixed memory layout 0x10000/0x20000/0x21000). Submissions whose code image collides with the data layout yield `invalidProgram` and are rejected (an explicit contract precondition).
- `manifest.sha256` is an in-repository anchor, not a signed trust root. Tampering with trusted files is detected by the CI diff gate, and merge judgement is human. Remote signature verification and public attestation are future work.
- Proof quality (brevity, automation) is not scored. Only contract satisfaction and the instruction count decide.
