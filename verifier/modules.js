import { scoreResult } from "../shared/contract.js";

// Lean 4.35 comparator compares these builtins even when they are not theorem dependencies.
export const exportRoots = "Mashu.Submission.contract Mashu.Direct.verifiedCounts Mashu.Direct.verifiedBehavior " +
  "Nat.add Nat.sub Nat.mul Nat.pow Nat.gcd Nat.div Nat.mod Nat.beq Nat.ble Nat.land Nat.lor Nat.xor " +
  "Nat.shiftLeft Nat.shiftRight String.ofList Char.ofNat List eagerReduce Nat String String.mk Char " +
  "optParam autoParam semiOutParam outParam Quot Quot.mk Quot.lift Quot.ind";

export function parseScore(log) {
  const lines = log.split("\n").filter((line) => /^score width=/.test(line));
  if (lines.length !== 8) throw new Error("invalid_metric_output");
  const counts = lines.map((line, index) => {
    const match = line.match(/^score width=(1|2|4|8) value=\d+ steps=(\d+)$/);
    if (!match || Number(match[1]) !== [1, 1, 2, 2, 4, 4, 8, 8][index]) throw new Error("invalid_metric_output");
    return Number(match[2]);
  });
  return scoreResult({ status: "accepted", counts, score: counts.reduce((a, b) => a + b, 0) });
}
export function comparisonModules(counts) {
  scoreResult({ status: "accepted", counts, score: counts.reduce((a, b) => a + b, 0) });
  const assertions = (proof) => `
set_option maxRecDepth 100000
set_option maxHeartbeats 0
namespace Mashu.Direct
theorem verifiedCounts : counts Mashu.Submission.Candidate = [${counts.join(", ")}] := ${proof}
theorem verifiedBehavior : behavior Mashu.Submission.Candidate = true := ${proof}
end Mashu.Direct
`;
  return {
    challenge: `import Mashu.Quic.Contract
import Mashu.Quic.Score
namespace Mashu.Submission
def Candidate : CodecAsm.Rv64.SAsm.Stmt := sorry
theorem contract : Mashu.Quic.QuicProgramContract (CodecAsm.Refinement.AsmCodec.program Candidate) := sorry
end Mashu.Submission
${assertions("by sorry")}`,
    solution: `import Mashu.Quic.Submission\nimport Mashu.Quic.Score\n${assertions("by decide +kernel")}`,
    config: {
      challenge_module: "Mashu.Quic.Challenge", solution_module: "Mashu.Quic.Solution",
      theorem_names: ["Mashu.Submission.contract", "Mashu.Direct.verifiedCounts", "Mashu.Direct.verifiedBehavior"],
      definition_names: ["Mashu.Submission.Candidate"],
      permitted_axioms: ["propext", "Quot.sound", "Classical.choice"],
      external_kernels: {
        "Lean paranoid": ["leanchecker-paranoid", "--silent", "--from-export"],
        "con-leche": ["con-leche", "--verified"],
        "con-ron": ["con-ron", "--verified"],
      },
    },
  };
}
