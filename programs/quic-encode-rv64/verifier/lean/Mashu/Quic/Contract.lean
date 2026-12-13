import CodecAsm.Spec.Codec.QuicVarint
import CodecAsm.Rv64.Execution
import CodecAsm.Rv64.Logic.Memory
import CodecAsm.Rv64.Logic.State
import CodecAsm.Rv64.Logic.WriteTrace
import CodecAsm.Refinement.AsmCodec.Programs
import CodecAsm.Refinement.AsmCodec.EncodeContract
import CodecAsm.Refinement.AsmCodec.QuicEncodeCorrect

/-!
# Mashu program `quic-encode-rv64`: the fixed verification contract

This file is a trusted grading input of the first public Mashu program
(program id `quic-encode-rv64`). It states the immutable all-valid-input
contract that every candidate RV64 QUIC varint encoder must satisfy, and it
forwards the pinned codec-asm proof assets that discharge the contract for the
baseline stream.

The statement must never change while the program is open. A defect freezes
the program and a successor is opened instead; old results are kept.
-/

set_option maxRecDepth 16384

namespace Mashu.Quic

/-- The candidate is a program: a concrete instruction array at a fixed base. -/
abbrev Program := CodecAsm.Rv64.Program

-- Pinned lowering helper: the exact instruction array scored for a candidate.
export CodecAsm.Refinement.AsmCodec (program)

/-! ## The fixed verification contract

Bound to the exact candidate instruction stream `p` (the program it states,
as lowered). For *every* valid input state the candidate must halt within the
fuel bound, return the ABI result of the pinned executable spec, write exactly
the spec's output bytes, and preserve every register demanded by the RISC-V
callee-saved convention plus the surrounding memory frame. -/

/-- The fixed all-valid-input contract every candidate stream must satisfy. -/
def QuicProgramContract (p : Program) : Prop :=
  ∀ (s : CodecAsm.Rv64.State) (base : CodecAsm.Rv64.Word) (bytes : Array UInt8)
      (frame : List CodecAsm.Rv64.Region),
    s.pc = 65536 → s.getReg .x11 = base →
    s.memory = CodecAsm.Rv64.Logic.heap base bytes true frame →
    base.toNat + bytes.size ≤ 2^64 → (s.getReg .x12).toNat ≤ bytes.size →
    p.valid s.memory = true → s.getReg .x1 = 0 →
    ∃ done, CodecAsm.Rv64.runUntil p 0 128 s = .ok done ∧ done.steps ≤ 128 ∧
      done.state.pc = 0 ∧
      CodecAsm.Refinement.AsmCodec.EncodePost
        (CodecAsm.Spec.Codec.QuicVarint.encode (s.getReg .x10).toNat)
        (s.getReg .x12).toNat base bytes frame done.state ∧
      CodecAsm.Rv64.Logic.PreservesCallee s done.state ∧
      CodecAsm.Rv64.Logic.WriteTrace p 0 base.toNat
        (base.toNat + (CodecAsm.Refinement.AsmCodec.encodeOutcome
          (CodecAsm.Spec.Codec.QuicVarint.encode (s.getReg .x10).toNat)
          (s.getReg .x12).toNat).2.length) done.steps s done.state

/-- The pinned codec-asm theorem discharges the contract for the baseline
    stream. Its axiom dependency set is checked to stay within the safe kernel
    set by the hygiene gate in `Mashu.Quic.Runner`. -/
theorem baseline_contract : QuicProgramContract
    CodecAsm.Refinement.AsmCodec.quicEncode :=
  CodecAsm.Refinement.AsmCodec.quic_encode_runUntil

end Mashu.Quic
