import CodecAsm.Asm.Codec.QuicVarint
import CodecAsm.Refinement.AsmCodec.QuicEncodeCorrect
import Mashu.Quic.Contract

/-!
# Mashu program `quic-encode-rv64`: the submission file (NOT a trusted grading input)

Outside participants replace this file in their fork with their own candidate
stream and proof, verify locally with `programs/quic-encode-rv64/verify.sh`,
and open a normal pull request. Two fixed shapes are graded:

1. `Mashu.Submission.Candidate` — the candidate instruction stream
   (`SAsm.Stmt`). The exact scored stream is its pinned lowering; see
   `program` in `Mashu.Quic.Contract`.
2. `Mashu.Submission.contract` — the fixed contract theorem for the candidate
   above, of type `Mashu.Quic.QuicProgramContract (program Candidate)`.

The template below is the shipped baseline champion: the pinned codec-asm
encoder with its upstream proof forwarded as-is.
-/

namespace Mashu.Submission

def Candidate : CodecAsm.Rv64.SAsm.Stmt := CodecAsm.Asm.Codec.QuicVarint.encode

/-- Fixed submission theorem shape. -/
theorem contract : Mashu.Quic.QuicProgramContract
    (CodecAsm.Refinement.AsmCodec.program Candidate) :=
  CodecAsm.Refinement.AsmCodec.quic_encode_runUntil

end Mashu.Submission
