import CodecAsm.Asm.Codec.QuicVarint
import Mashu.Quic.Contract

/-! Bad submission: the proof is a `sorry`. The fixed hygiene gate must reject
    it with an unexpected-proof-dependency error on `sorryAx`. -/

namespace Mashu.Submission

def Candidate : CodecAsm.Rv64.SAsm.Stmt := CodecAsm.Asm.Codec.QuicVarint.encode

theorem contract : Mashu.Quic.QuicProgramContract
    (CodecAsm.Refinement.AsmCodec.program Candidate) := by sorry

end Mashu.Submission
