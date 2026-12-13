import CodecAsm.Asm.Codec.UnsignedVarint
import CodecAsm.Refinement.AsmCodec.QuicEncodeCorrect
import Mashu.Quic.Contract

/-! Bad submission: a different (unsigned varint) stream graded with the QUIC
    baseline proof. The fixed acceptance theorem fails to type-check because
    the contract proof is about a different instruction stream. -/

namespace Mashu.Submission

def Candidate : CodecAsm.Rv64.SAsm.Stmt := CodecAsm.Asm.Codec.UnsignedVarint.encode

theorem contract : Mashu.Quic.QuicProgramContract
    (CodecAsm.Refinement.AsmCodec.program Candidate) :=
  CodecAsm.Refinement.AsmCodec.quic_encode_runUntil

end Mashu.Submission
