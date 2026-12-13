import CodecAsm.Spec.Codec.QuicVarint
import CodecAsm.Rv64.Execution
import CodecAsm.Rv64.Encoding
import CodecAsm.Rv64.Logic.Memory
import CodecAsm.Rv64.Logic.Writes
import CodecAsm.Refinement.AsmCodec.Programs
import CodecAsm.Refinement.AsmCodec.EncodeContract
import CodecAsm.Codegen.Assembly
import Lean
import Lean.Util.CollectAxioms
import Lean.Elab.Command
import Mashu.Quic.Contract
import Mashu.Quic.Metric
import Mashu.Quic.Submission

/-!
# Mashu program `quic-encode-rv64`: the grading runner (trusted)

Build-time gates and the deterministic metric runner. This file and the other
trusted files are hash-pinned in `verifier/manifest.sha256`; changes to them
require maintainer review and are flagged in CI for every pull request.
-/

namespace Mashu.Quic

/-! ## Fixed acceptance and hygiene gates (build time)

`acceptance` re-states the immutable contract for the submission's candidate
and discharges it with the submission's theorem. If the theorem states anything
other than the fixed contract for the stream it defines, the build fails. -/

/-- Fixed acceptance: type-checks the submission theorem against the
    immutable contract, for the exact stream it defines. -/
theorem acceptance : QuicProgramContract
    (program Mashu.Submission.Candidate) :=
  Mashu.Submission.contract

open Lean in
run_cmd do
  let env ← Lean.getEnv
  let allowed := [`propext, `Quot.sound, `Classical.choice]
  unless (env.find? `Mashu.Submission.Candidate).isSome do
    Lean.throwError "missing `Mashu.Submission.Candidate` — submissions must define the candidate stream under `Mashu.Submission`"
  unless (env.find? `Mashu.Submission.contract).isSome do
    Lean.throwError "missing `Mashu.Submission.contract` — submissions must state the fixed contract theorem"
  unless (env.find? `Mashu.Submission.contract).map (fun ci => ci.isTheorem) == some true do
    Lean.throwError "`Mashu.Submission.contract` must be a theorem, not an axiom or definition"
  for (name, _info) in env.constants.toList do
    if (`Mashu.Submission).isPrefixOf name then
      for dependency in ← Lean.collectAxioms name do
        unless allowed.contains dependency do
          Lean.throwError s!"unexpected proof dependency in {name}: {dependency}"
  for dependency in ← Lean.collectAxioms `Mashu.Quic.acceptance do
    unless allowed.contains dependency do
      Lean.throwError s!"unexpected proof dependency in Mashu.Quic.acceptance: {dependency}"

/-! ## Fixed machine layout of the grade runs

Code image at the pinned base `0x10000`; a writable 32-byte buffer at
`0x20000` (a0 = value, a1 = base, a2 = capacity); a protected read-only region
at `0x21000` standing in for the caller's frame; all other registers zero
(callee-saved check baseline). -/

def bufferRegion (size : Nat) : CodecAsm.Rv64.Region :=
  { base := 0x20000, bytes := (List.replicate size 0xaa).toArray, writable := true }

def guardRegion : CodecAsm.Rv64.Region :=
  { base := 0x21000, bytes := (List.replicate 16 0x5a).toArray, writable := false }

def initialState (value capacity bufferSize : Nat) : CodecAsm.Rv64.State :=
  let mem : CodecAsm.Rv64.Memory := { regions := #[bufferRegion bufferSize, guardRegion] }
  (((({ pc := 0x10000, memory := mem } : CodecAsm.Rv64.State).setReg .x10
      (BitVec.ofNat 64 (value % 2^64))).setReg .x11 0x20000)
      |>.setReg .x12 (BitVec.ofNat 64 (capacity % 2^64)))

def toHex (b : ByteArray) : String :=
  let digits := "0123456789abcdef".toList.toArray
  String.join (b.data.toList.map (fun (byte : UInt8) =>
    String.ofList [digits[byte.toNat / 16]!, digits[byte.toNat % 16]!]))

/-- Machine-run result registers and memory bytes, for spec comparison. -/
structure RunResult where
  ok : Bool
  steps : Nat
  x10 : CodecAsm.Rv64.Word
  x11 : CodecAsm.Rv64.Word
  x12 : CodecAsm.Rv64.Word
  buffer : List UInt8
  guard : List UInt8

def runState (p : Program) (state : CodecAsm.Rv64.State) : RunResult :=
  match CodecAsm.Rv64.runUntil p 0 128 state with
  | .ok done =>
    let bufferBytes := (done.state.memory.regions.getD 0 (bufferRegion 0)).bytes
    let guardBytes := (done.state.memory.regions.getD 1 guardRegion).bytes
    { ok := true, steps := done.steps, x10 := done.state.getReg .x10,
      x11 := done.state.getReg .x11, x12 := done.state.getReg .x12,
      buffer := bufferBytes.toList, guard := guardBytes.toList }
  | .error _ =>
    { ok := false, steps := 0, x10 := 0, x11 := 0, x12 := 0, buffer := [], guard := [] }

/-- Expected outcome (status, output bytes) computed from the pinned spec. -/
def expectedOutcome (value capacity : Nat) : CodecAsm.Rv64.Word × List UInt8 :=
  CodecAsm.Refinement.AsmCodec.encodeOutcome
    (CodecAsm.Spec.Codec.QuicVarint.encode value) capacity

def specDisagrees (value : Nat) (bytes : List UInt8) : Bool :=
  match CodecAsm.Spec.Codec.QuicVarint.encode value with
  | .ok out => out != bytes
  | .error _ => true

def fail (msg : String) : IO UInt32 := do IO.eprintln s!"FAIL: {msg}"; return 1

/-! ## Behavior checks (not scored) -/

def checkBehavior (p : Program) : IO (Option String) := do
  for (value, bytes) in rfcExamples do
    if specDisagrees value bytes then
      return some s!"RFC 9000 reference {value} disagrees with the pinned bytes ({bytes})"
  for (value, capacity) in behaviorCorpus do
    let r := runState p (initialState value capacity 32)
    let (status, bytes) := expectedOutcome value capacity
    if ¬r.ok then
      return some s!"value {value}: machine did not run cleanly within the 128-instruction bound"
    if r.x10.toNat != status.toNat || r.x11.toNat != bytes.length || r.x12.toNat != 0 then
      return some s!"value {value} capacity {capacity}: registers (x10={r.x10} x11={r.x11} x12={r.x12}) disagree with the spec outcome (status {status.toNat}, length {bytes.length})"
    if r.buffer.take bytes.length != bytes then
      return some s!"value {value} capacity {capacity}: buffer bytes disagree with the spec encoding"
    let patched := (CodecAsm.Rv64.Logic.patchBytes (List.replicate 32 0xaa).toArray 0 bytes).toList
    if r.buffer.take 32 != patched then
      return some s!"value {value}: memory outside the output span changed"
    if r.guard != (List.replicate 16 0x5a) then
      return some s!"value {value}: the protected frame region changed"
  return none

/-! ## Score runs -/

def scoreOne (p : Program) (value capacity : Nat) : IO (Option (Nat × Nat × String)) := do
  let r := runState p (initialState value capacity 32)
  let (status, bytes) := expectedOutcome value capacity
  unless r.ok && status.toNat == 0 do
    return none
  return some (bytes.length, r.steps, s!"width={bytes.length} value={value} steps={r.steps}")

def checkBaselinePins (perRuns : List Nat) (perWidth : List (Nat × Nat)) (total : Nat)
    (size : Nat) : IO (Except String Unit) := do
  unless perRuns == baselinePerVector do
    return .error s!"pinned baseline stream with per-vector counts {perRuns} != pinned {baselinePerVector}"
  unless perWidth == baselinePerWidth do
    return .error s!"pinned baseline stream with per-width totals {perWidth} != pinned {baselinePerWidth}"
  unless total == baselineTotal do
    return .error s!"pinned baseline stream with total {total} != pinned {baselineTotal}"
  unless size == baselineStaticSize do
    return .error s!"pinned baseline stream with static size {size} != pinned {baselineStaticSize}"
  return .ok ()

def main : IO UInt32 := do
  let p := program Mashu.Submission.Candidate
  let streamHex := match CodecAsm.Rv64.encodeProgram p.code with
    | .ok bytes => toHex bytes
    | .error _ => "unencodable"
  unless streamHex != "unencodable" do
    return ← fail "the candidate stream contains instructions the pinned encoder cannot encode"
  IO.println s!"stream: size={p.code.size} hex={streamHex}"
  let pinned := streamHex == baselineStreamHex
  if pinned then
    IO.println "baseline pin: candidate stream equals the pinned codec-asm stream"
  match ← checkBehavior p with
  | some err => return ← fail err
  | none => IO.println "behavior corpus: outcomes, output bytes, error paths and frame region match the pinned spec"
  let mut perWidthTotals : List (Nat × Nat) := []
  let mut perRuns : List Nat := []
  let mut total : Nat := 0
  for (w, vectors) in scoringClasses do
    let mut classSum : Nat := 0
    for (value, capacity) in vectors do
      match ← scoreOne p value capacity with
      | none => return ← fail s!"scoring vector {value}: no successful encode within the contract bound"
      | some (width, steps, line) =>
        unless width == w do
          return ← fail s!"scoring vector {value}: expected a {w}-byte encoding, machine wrote {width} bytes"
        IO.println s!"score {line}"
        perRuns := steps :: perRuns
        classSum := classSum + steps
        total := total + steps
    perWidthTotals := (w, classSum) :: perWidthTotals
  perWidthTotals := perWidthTotals.reverse
  IO.println "per-width scores (equal weight: two boundary runs per class):"
  for (w, sum) in perWidthTotals do
    IO.println s!"  {w}-byte: {sum}"
  IO.println s!"final score (lower is better): {total}"
  if pinned then
    match ← checkBaselinePins perRuns.reverse perWidthTotals total p.code.size with
    | .ok () => IO.println s!"baseline pins: per-vector {perRuns.reverse} per-width {perWidthTotals} total={total} size={p.code.size} all match"
    | .error err => return ← fail err
  IO.println "verified: contract accepted, metric reproduced"
  return 0

end Mashu.Quic

-- Lake executables resolve the entry point at the root of the root module;
-- a namespaced `main` would leave the exe as the bare Lean frontend.
def main : IO UInt32 := Mashu.Quic.main
