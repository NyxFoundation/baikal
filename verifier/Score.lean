import Mashu.Quic.Contract
import Mashu.Quic.Metric

namespace Mashu.Direct
open CodecAsm.Rv64 CodecAsm.Refinement.AsmCodec
open Mashu.Quic

def initialState (value capacity : Nat) : State :=
  let buffer : Region := { base := 0x20000, bytes := (List.replicate 32 0xaa).toArray, writable := true }
  let guard : Region := { base := 0x21000, bytes := (List.replicate 16 0x5a).toArray, writable := false }
  let mem : Memory := { regions := #[buffer, guard] }
  (((({ pc := 0x10000, memory := mem } : State).setReg .x10
    (BitVec.ofNat 64 (value % 2^64))).setReg .x11 0x20000)
    |>.setReg .x12 (BitVec.ofNat 64 (capacity % 2^64)))

def counts (candidate : SAsm.Stmt) : List Nat :=
  scoringClasses.flatMap fun (_, vectors) => vectors.map fun (value, capacity) =>
    match runUntil (program candidate) 0 128 (initialState value capacity) with
    | .ok result => result.steps
    | .error _ => 0

def behaviorOne (candidate : SAsm.Stmt) (value capacity : Nat) : Bool :=
  match runUntil (program candidate) 0 128 (initialState value capacity) with
  | .error _ => false
  | .ok result =>
    let state := result.state
    let (status, bytes) := encodeOutcome (CodecAsm.Spec.Codec.QuicVarint.encode value) capacity
    let buffer := state.memory.regions[0]?.map (·.bytes)
    let guard := state.memory.regions[1]?.map (·.bytes)
    state.getReg .x10 == status && state.getReg .x11 == BitVec.ofNat 64 bytes.length &&
      state.getReg .x12 == 0 &&
      buffer == some (Logic.patchBytes (List.replicate 32 0xaa).toArray 0 bytes) &&
      guard == some (List.replicate 16 0x5a).toArray

def behavior (candidate : SAsm.Stmt) : Bool :=
  behaviorCorpus.all (fun (value, capacity) => behaviorOne candidate value capacity) &&
  scoringClasses.all (fun (_, vectors) => vectors.all fun (value, capacity) => behaviorOne candidate value capacity) &&
  rfcExamples.all (fun (value, bytes) => match CodecAsm.Spec.Codec.QuicVarint.encode value with
    | .ok actual => actual == bytes | .error _ => false) &&
  (match encodeProgram (program candidate).code with | .ok _ => true | .error _ => false)

end Mashu.Direct
