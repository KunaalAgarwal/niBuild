#!/usr/bin/env bash
# Test: AFNI 3dAllineate (Affine Registration)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="3dAllineate"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_fmri_data

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
source:
  class: File
  path: "${AFNI_BOLD_MEAN}"
base:
  class: File
  path: "${T1_RES}"
prefix: "allineate"
warp: shift_rotate
onepass: true
oned_matrix_save: "allineate.aff12.1D"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_afni "${TOOL_OUT}/allineate+orig.HEAD"
verify_afni_data "${TOOL_OUT}/allineate+orig.HEAD"
verify_file "${TOOL_OUT}/allineate.aff12.1D"
verify_log "$TOOL"

# ── Test 2: NIfTI output (the prefix names a .nii.gz file) ────────
sed 's|^prefix: "allineate"$|prefix: "allineate_nii.nii.gz"|' "${JOB_DIR}/${TOOL}.yml" > "${JOB_DIR}/${TOOL}_nifti.yml"

run_tool "${TOOL}_nifti" "${JOB_DIR}/${TOOL}_nifti.yml" "$CWL"

echo "── Verifying ${TOOL}_nifti outputs ──"
verify_nifti "${OUT_DIR}/${TOOL}_nifti/allineate_nii.nii.gz"
verify_log "${TOOL}_nifti"
