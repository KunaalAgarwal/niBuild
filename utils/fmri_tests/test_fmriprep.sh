#!/usr/bin/env bash
# Test: fMRIPrep (start-up check)
#
# Runs the container with --boilerplate-only. fMRIPrep reads the dataset,
# checks the FreeSurfer license, finds its templates, builds its workflow and
# writes the methods text. It processes no image, so this takes about a minute
# where a full run takes hours.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="fmriprep"
LIB="fmriprep"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_bids_dataset

FS_DATA_DIR="${ROOT_DIR}/tests/data/freesurfer"
if [[ -z "$LICENSE_FILE" && -f "${FS_DATA_DIR}/license.txt" ]]; then
  LICENSE_FILE="${FS_DATA_DIR}/license.txt"
fi
if [[ -z "$LICENSE_FILE" || ! -f "$LICENSE_FILE" ]]; then
  die "FreeSurfer license not found. Set FS_LICENSE or place license.txt at ${FS_DATA_DIR}/license.txt"
fi

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
bids_dir:
  class: Directory
  path: "${BIDS_DIR}"
fs_license_file:
  class: File
  path: "${LICENSE_FILE}"
participant_label: ["${BIDS_LABEL}"]
output_spaces: ["MNI152NLin2009cAsym:res-2", "MNI152NLin6Asym"]
ignore: [fieldmaps, slicetiming]
skull_strip_t1w: force
boilerplate_only: true
nprocs: 2
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_directory "${TOOL_OUT}/fmriprep/logs"
verify_file "${TOOL_OUT}/fmriprep/logs/CITATION.md"
verify_file "${TOOL_OUT}/fmriprep.log"
if grep -q "nodes built successfully" "${TOOL_OUT}/fmriprep.log"; then
  echo "  FOUND: $(grep -o "fMRIPrep workflow graph with [0-9]* nodes built successfully" "${TOOL_OUT}/fmriprep.log")"
else
  echo "  FAIL: fmriprep.log does not report a built workflow"
  exit 1
fi
verify_log "$TOOL"
