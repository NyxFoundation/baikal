#!/usr/bin/env bash
# One local verification command for the first public Mashu program
# (`quic-encode-rv64`). Trusted grading inputs are hash-checked against
# verifier/manifest.sha256 before anything is graded.
#
# Usage:
#   programs/quic-encode-rv64/verify.sh                       # verify the shipped champion
#   programs/quic-encode-rv64/verify.sh --candidate FILE.lean # verify FILE.lean as the submission
#
# Prerequisites (no secrets, no accounts, no tokens):
#   bash, git, curl and elan (https://elan.lean-lang.org — installs the
#   pinned Lean toolchain on demand). First run downloads the pinned
#   dependencies and compiles them; later runs are incremental.
set -euo pipefail

PROGRAM_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFIER_DIR="${PROGRAM_DIR}/verifier"
SUBMISSION="lean/Mashu/Quic/Submission.lean"

usage() {
  cat <<'USAGE'
Usage:
  verify.sh                       verify the shipped champion submission
  verify.sh --candidate FILE.lean verify FILE.lean as the submission (used for
                                  drafting submissions and for the self-tests;
                                  the working tree is restored afterwards)
Prerequisites: bash, git, curl, elan. Everything else is fetched anonymously
by pinned git revisions and built locally. The run needs no credentials.
USAGE
}

case "${1:-}" in
  ""|-h|--help) usage; [ -n "${1:-}" ] && exit 0 ;;
  --candidate)
    [ -n "${2:-}" ] && [ -z "${3:-}" ] || {
      echo "verify.sh: --candidate needs exactly one .lean file (see --help)" >&2
      exit 2
    }
    CANDIDATE="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
    ;;
  *)
    echo "verify.sh: unknown option '$1' (see --help)" >&2
    exit 2
    ;;
esac

if ! command -v elan >/dev/null 2>&1 && ! command -v lake >/dev/null 2>&1; then
  echo "verify.sh: elan/lake not found. Install Lean's toolchain manager first:" >&2
  echo "  curl -sSfL https://elan.lean-lang.org/elan-init.sh | sh -s -- -y --default-toolchain none" >&2
  exit 2
fi
command -v git >/dev/null 2>&1 || { echo "verify.sh: git is required" >&2; exit 2; }
command -v curl >/dev/null 2>&1 || {
  echo "verify.sh: curl is required to fetch the pinned git dependencies" >&2
  exit 2
}

cd "${VERIFIER_DIR}"

# Trusted grading inputs must match the pinned manifest byte for byte. A
# mismatch means the files being graded are not the files the program pinned.
output="$(sha256sum --quiet --check manifest.sha256 2>&1)" || {
  echo "verify.sh: trusted grading inputs changed against verifier/manifest.sha256:" >&2
  echo "${output}" | sed 's/^/verify.sh: /' >&2
  echo "verify.sh: restore the files, or open a review of the program if this change is intended." >&2
  exit 3
}

BACKUP_FILE=""
restore() {
  if [ -n "${BACKUP_FILE}" ] && [ -f "${BACKUP_FILE}" ]; then
    cp "${BACKUP_FILE}" "${VERIFIER_DIR}/${SUBMISSION}"
    rm -f "${BACKUP_FILE}"
  fi
}
trap restore EXIT

if [ -n "${CANDIDATE:-}" ]; then
  [ -f "${CANDIDATE}" ] || {
    echo "verify.sh: candidate file not found: ${CANDIDATE}" >&2
    exit 2
  }
  BACKUP_FILE="$(mktemp)"
  cp "${SUBMISSION}" "${BACKUP_FILE}"
  cp "${CANDIDATE}" "${SUBMISSION}"
fi

if ! lake build >/dev/null 2>&1; then
  echo "verify.sh: the Lean verification build failed:" >&2
  lake build 2>&1 | tail -40 >&2
  exit 4
fi

lake exe mashu-verify
