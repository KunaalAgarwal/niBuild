#!/usr/bin/env bash
# Test: AFNI 3dTcorr1D (Voxelwise Correlation with 1D File)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="3dTcorr1D"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_fmri_data

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
xset:
  class: File
  path: "${BOLD_CLIP_RES}"
y1D:
  class: File
  path: "${STIM_1D}"
prefix: "tcorr1d"
mask:
  class: File
  path: "${AFNI_BOLD_MASK}"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_afni "${TOOL_OUT}/tcorr1d+orig.HEAD"
verify_afni_data "${TOOL_OUT}/tcorr1d+orig.HEAD"
verify_log "$TOOL"

# ── Test 2: NIfTI output (the prefix names a .nii.gz file) ────────
sed 's|^prefix: "tcorr1d"$|prefix: "tcorr1d_nii.nii.gz"|' "${JOB_DIR}/${TOOL}.yml" > "${JOB_DIR}/${TOOL}_nifti.yml"

run_tool "${TOOL}_nifti" "${JOB_DIR}/${TOOL}_nifti.yml" "$CWL"

echo "── Verifying ${TOOL}_nifti outputs ──"
verify_nifti "${OUT_DIR}/${TOOL}_nifti/tcorr1d_nii.nii.gz"
verify_log "${TOOL}_nifti"
