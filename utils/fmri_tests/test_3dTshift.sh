#!/usr/bin/env bash
# Test: AFNI 3dTshift (Slice Timing Correction)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="3dTshift"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_fmri_data

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
input:
  class: File
  path: "${BOLD_CLIP_RES}"
prefix: "tshift"
tpattern: "alt+z"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_afni "${TOOL_OUT}/tshift+orig.HEAD"
# The data file comes with the header
if [[ -s "${TOOL_OUT}/tshift+orig.BRIK" || -s "${TOOL_OUT}/tshift+orig.BRIK.gz" ]]; then
  echo "  FOUND: data file of tshift+orig"
else
  echo "  FAIL: MISSING: tshift+orig.BRIK"
  exit 1
fi
verify_log "$TOOL"

# ── Test 2: NIfTI output (the prefix names a .nii.gz file) ────────
cat > "${JOB_DIR}/${TOOL}_nifti.yml" <<EOF
input:
  class: File
  path: "${BOLD_CLIP_RES}"
prefix: "tshift_nii.nii.gz"
tpattern: "alt+z"
EOF

run_tool "${TOOL}_nifti" "${JOB_DIR}/${TOOL}_nifti.yml" "$CWL"

echo "── Verifying ${TOOL}_nifti outputs ──"
verify_nifti "${OUT_DIR}/${TOOL}_nifti/tshift_nii.nii.gz"
verify_log "${TOOL}_nifti"
