#!/usr/bin/env bash
# Self-tests of Mashu program `quic-encode-rv64`: good and bad submissions.
# Deterministic; runs the same verify.sh an outside participant runs.
# Run from anywhere:  bash programs/quic-encode-rv64/tests/run.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROGRAM_DIR="$(dirname "${HERE}")"
VERIFY="${PROGRAM_DIR}/verify.sh"

pass() { echo "PASS  $1"; }
fail_msg() {
  echo "FAIL  $1" >&2
  shift
  while [ $# -gt 0 ]; do echo "      $1" >&2; shift; done
  exit 1
}

capture() {
  local out logfile
  logfile="$(mktemp)"
  set +e
  bash "${VERIFY}" "$@" >"${logfile}" 2>&1
  local rc=$?
  set -e
  out="$(<"${logfile}")"
  LAST_RC=${rc}
  LAST_OUT="${out}"
  rm -f "${logfile}"
}

# 1. The shipped champion (template = pinned baseline) verifies.
capture
[ "${LAST_RC}" -eq 0 ] || fail_msg "champion verification failed (rc=${LAST_RC})" "${LAST_OUT}"
grep -q "final score (lower is better): 446" <<<"${LAST_OUT}" \
  || fail_msg "champion score is not the pinned 446" "${LAST_OUT}"
grep -q "baseline pins.*all match" <<<"${LAST_OUT}" \
  || fail_msg "baseline pins did not match" "${LAST_OUT}"
grep -q "verified: contract accepted" <<<"${LAST_OUT}" \
  || fail_msg "acceptance line missing" "${LAST_OUT}"
pass "shipped champion verifies with pinned score 446"

# 2. The copyable submission template verifies as a --candidate.
capture --candidate "${PROGRAM_DIR}/SUBMISSION_TEMPLATE.lean"
[ "${LAST_RC}" -eq 0 ] || fail_msg "submission template failed (rc=${LAST_RC})" "${LAST_OUT}"
pass "copyable submission template verifies"

# 3. Bad: a sorry proof is rejected by the hygiene gate with sorryAx.
capture --candidate "${HERE}/fixtures/bad/sorry-proof.lean"
[ "${LAST_RC}" -ne 0 ] || fail_msg "sorry proof was accepted" "${LAST_OUT}"
grep -q "sorryAx" <<<"${LAST_OUT}" \
  || fail_msg "sorry rejection did not name sorryAx" "${LAST_OUT}"
pass "sorry proof rejected (sorryAx named)"

# 4. Bad: a different stream graded with the baseline proof is rejected.
capture --candidate "${HERE}/fixtures/bad/wrong-stream.lean"
[ "${LAST_RC}" -ne 0 ] || fail_msg "wrong-stream submission was accepted" "${LAST_OUT}"
pass "different stream with wrong proof rejected"

# 5. Bad: a hand-declared axiom is rejected by the hygiene gate.
capture --candidate "${HERE}/fixtures/bad/declared-axiom.lean"
[ "${LAST_RC}" -ne 0 ] || fail_msg "axiom-backed proof was accepted" "${LAST_OUT}"
grep -q "unexpected proof dependency" <<<"${LAST_OUT}" \
  || fail_msg "axiom rejection did not name the hygiene gate" "${LAST_OUT}"
pass "declared axiom rejected"

# 6. Bad: a padded stream with the baseline proof is rejected.
capture --candidate "${HERE}/fixtures/bad/mutated-stream.lean"
[ "${LAST_RC}" -ne 0 ] || fail_msg "padded-stream submission was accepted" "${LAST_OUT}"
pass "padded stream with wrong proof rejected"

# 7. Tampering with a trusted grading input is caught by the manifest.
TAMPER="${PROGRAM_DIR}/verifier/lean/Mashu/Quic/Metric.lean"
BACKUP="$(mktemp)"
cp "${TAMPER}" "${BACKUP}"
trap 'cp "${BACKUP}" "${TAMPER}"; rm -f "${BACKUP}"' EXIT
sed -i 's/def baselineTotal : Nat := 446/def baselineTotal : Nat := 445/' "${TAMPER}"
capture
[ "${LAST_RC}" -eq 3 ] || fail_msg "tampered metric did not exit 3 (rc=${LAST_RC})" "${LAST_OUT}"
grep -q "changed against verifier/manifest.sha256" <<<"${LAST_OUT}" \
  || fail_msg "tamper rejection did not name the manifest" "${LAST_OUT}"
pass "tampered trusted input rejected by hash manifest"

echo "all good/bad submission self-tests passed"
