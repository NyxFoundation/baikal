import CodecAsm.Asm.Codec.QuicVarint
import CodecAsm.Refinement.AsmCodec.QuicEncodeCorrect
import Mashu.Quic.Contract

/-! Bad submission: the pinned upstream stream padded with a no-op store to
    x0 and graded with the unmodified baseline proof. A padding that changes
    the scored instruction count must not pass on the baseline's proof; the
    fixed acceptance theorem fails to type-check because the proof is about
    the upstream stream. -/

namespace Mashu.Submission

def Candidate : CodecAsm.Rv64.SAsm.Stmt :=
  .seq (.block [.ADDI .x0 .x0 0]) CodecAsm.Asm.Codec.QuicVarint.encode

theorem contract : Mashu.Quic.QuicProgramContract
    (CodecAsm.Refinement.AsmCodec.program Candidate) :=
  CodecAsm.Refinement.AsmCodec.quic_encode_runUntil

end Mashu.Submission
