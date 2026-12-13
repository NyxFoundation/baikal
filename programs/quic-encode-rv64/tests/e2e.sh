#!/usr/bin/env bash
# Clean-checkout end-to-end reproduction of Mashu program `quic-encode-rv64`.
# Clones the repo HEAD into a temporary directory (or checks out a given ref /
# remote path) and runs the one verify command an outside consumer would run.
# Run from a repo root:  bash programs/quic-encode-rv64/tests/e2e.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${HERE}/../../.." && pwd)"
SRC="${1:-${REPO_ROOT}}"

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

echo "e2e: cloning ${SRC} into a clean checkout"
# Anonymous clone by local path or https URL; no credentials involved.
git -c credential.helper= clone --quiet "${SRC}" "${TMP}/repo"

echo "e2e: running the one verify command in the clean checkout"
cd "${TMP}/repo"
bash programs/quic-encode-rv64/verify.sh

echo "e2e: clean-checkout reproduction passed"
