import CodecAsm.Spec.Codec.QuicVarint
import CodecAsm.Rv64.Execution
import CodecAsm.Refinement.AsmCodec.Programs
import CodecAsm.Refinement.AsmCodec.EncodeContract
import CodecAsm.Codegen.Assembly

/-!
# Mashu program `quic-encode-rv64`: the fixed metric and baseline pins

Trusted grading input. The scoring corpus, the equal-weight aggregation rule,
and the pinned baseline numbers of the first public Mashu program. The pinned
numbers were measured with the pinned codec-asm execution layer
(`LeanAsm.Rv64.runUntil`, fuel 128) and are re-checked every verification run.
-/

namespace Mashu.Quic

/-! ## Fixed scoring corpus

Min and max boundary value per 1/2/4/8-byte width class, one run each, so
every class carries an equal weight of two runs. Values stay untouched while
the program is open. -/

def scoringClasses : List (Nat × List (Nat × Nat)) :=
  [(1, [(0, 8), (63, 8)]), (2, [(64, 8), (16383, 8)]),
    (4, [(16384, 8), (1073741823, 8)]), (8, [(1073741824, 8), (4611686018427387903, 8)])]

/-! ## Fixed behavior corpus (checked, not scored)

Middle-of-class values, the RFC's own examples, capacity boundary cases, and
overflow paths. Outcomes are compared against the pinned executable spec, the
reference byte table below, and a write-protected foreign region that emulates
the caller's frame. -/

def behaviorCorpus : List (Nat × Nat) :=
  [(1, 8), (8, 8), (10000, 2), (10000, 1), (10000, 0), (15279328330, 9),
    (16384, 4), (16384, 3), (1073741830, 8),
    (4611686018427387904, 8), (4611686018427387905, 8),
    (18446744073709551615, 8)]

/-- RFC 9000 §16 reference encodings, pinned so that a changed spec cannot
    silently pass. Byte values cross-checked against the RFC 9000 §16 /
    Appendix A.1 decode algorithm. -/
def rfcExamples : List (Nat × List UInt8) :=
  [(0, [0x00]), (63, [0x3f]), (64, [0x40, 0x40]), (16383, [0x7f, 0xff]),
   (16384, [0x80, 0x00, 0x40, 0x00]), (1073741823, [0xbf, 0xff, 0xff, 0xff]),
   (1073741824, [0xc0, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00]),
   (4611686018427387903, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])]

/-! ## Pinned baseline

Baseline stream: the codec-asm RV64 QUIC varint encoder, pinned at rev
`9febc638a422db3fd3745a1824bc7df65858a56a` (its Lean 4 / LeanAsm / Kraken pins
are recorded in `lakefile.toml` and `lake-manifest.json`). Dynamic counts are
exact executed-instruction counts from the execution layer. -/

def baselineStreamHex : String :=
  "9352e503638c0200130520009305000013060000678000006f00400a135365006318030093021000930300006f0040031353e5006318030093022000930300046f0000021353e5016318030093024000930300086f00c000930280009303000c637c5600130510009305000013060000678000006f008004938f02001383f2ff1313330063840202335e6500137efe0f336e7e002380c501938515009382f2ff130383ff930300006ff0dffd93850f00130600001305000067800000"

/-- Per scoring vector, in corpus order. -/
def baselinePerVector : List Nat := [26, 26, 38, 38, 60, 60, 99, 99]

/-- Per width class (equal weight: two runs each). -/
def baselinePerWidth : List (Nat × Nat) := [(1, 52), (2, 76), (4, 120), (8, 198)]

/-- The reproducible baseline score of the first public Mashu program. -/
def baselineTotal : Nat := 446

/-- Static instruction count of the pinned baseline stream. -/
def baselineStaticSize : Nat := 47

end Mashu.Quic
