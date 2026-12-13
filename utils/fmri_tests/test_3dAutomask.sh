#!/usr/bin/env bash
# Test: AFNI 3dAutomask (Automatic Brain Masking)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="3dAutomask"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_fmri_data

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
input:
  class: File
  path: "${AFNI_BOLD_MEAN}"
prefix: "automask"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_afni "${TOOL_OUT}/automask+orig.HEAD"
# The data file comes with the header
if [[ -s "${TOOL_OUT}/automask+orig.BRIK" || -s "${TOOL_OUT}/automask+orig.BRIK.gz" ]]; then
  echo "  FOUND: data file of automask+orig"
else
  echo "  FAIL: MISSING: automask+orig.BRIK"
  exit 1
fi
verify_log "$TOOL"

# ── Test 2: NIfTI output (the prefix names a .nii.gz file) ────────
cat > "${JOB_DIR}/${TOOL}_nifti.yml" <<EOF
input:
  class: File
  path: "${AFNI_BOLD_MEAN}"
prefix: "automask_nii.nii.gz"
EOF

run_tool "${TOOL}_nifti" "${JOB_DIR}/${TOOL}_nifti.yml" "$CWL"

echo "── Verifying ${TOOL}_nifti outputs ──"
verify_nifti "${OUT_DIR}/${TOOL}_nifti/automask_nii.nii.gz"
verify_log "${TOOL}_nifti"
