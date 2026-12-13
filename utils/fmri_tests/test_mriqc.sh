#!/usr/bin/env bash
# Test: MRIQC (start-up check)
#
# Runs the container with --dry-run. MRIQC reads the dataset, finds its
# templates and builds its workflows. It processes no image, so this takes
# under a minute.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mriqc"
LIB="mriqc"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_bids_dataset

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
bids_dir:
  class: Directory
  path: "${BIDS_DIR}"
participant_label: ["${BIDS_LABEL}"]
modalities: [T1w, bold]
dry_run: true
no_sub: true
nprocs: 2
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_directory "${TOOL_OUT}/mriqc/logs"
verify_file "${TOOL_OUT}/mriqc/dataset_description.json"
verify_file "${TOOL_OUT}/mriqc.log"
if grep -q "Workflow building finished (exit code 0)" "${TOOL_OUT}/mriqc.log"; then
  echo "  FOUND: workflow building finished (exit code 0)"
else
  echo "  FAIL: mriqc.log does not report a built workflow"
  exit 1
fi
verify_log "$TOOL"
