import CodecAsm.Asm.Codec.QuicVarint
import CodecAsm.Refinement.AsmCodec.QuicEncodeCorrect
import Mashu.Quic.Contract

/-! Bad submission: the contract theorem leans on a hand-declared axiom. The
    fixed hygiene gate must reject every axiom outside the safe kernel set. -/

namespace Mashu.Submission

axiom claimed : ∀ p : CodecAsm.Rv64.Program, Mashu.Quic.QuicProgramContract p

def Candidate : CodecAsm.Rv64.SAsm.Stmt := CodecAsm.Asm.Codec.QuicVarint.encode

theorem contract : Mashu.Quic.QuicProgramContract
    (CodecAsm.Refinement.AsmCodec.program Candidate) := claimed _

end Mashu.Submission
