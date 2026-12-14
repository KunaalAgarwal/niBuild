#!/usr/bin/env bash
# Test: AFNI auto_tlrc (Automatic Talairach Transformation)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="auto_tlrc"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_templates

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
input:
  class: File
  path: "${AUTO_TLRC_INPUT}"
base:
  class: File
  path: "${AUTO_TLRC_BASE_RES}"
no_ss: true
maxite: 1
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

# The wrapper copies its input to a NIfTI file, so the result is <copy>_at.nii
verify_nifti "${TOOL_OUT}/auto_tlrc_input_at.nii"
verify_file "${TOOL_OUT}/auto_tlrc_input_at.Xat.1D"
verify_log "$TOOL"
verify_file_optional "${TOOL_OUT}/auto_tlrc_stderr.log"

# ── Test 2: a custom suffix names the output ─────────────────
sed 's|^maxite: 1$|maxite: 1\nsuffix: _mni|' "${JOB_DIR}/${TOOL}.yml" > "${JOB_DIR}/${TOOL}_suffix.yml"

run_tool "${TOOL}_suffix" "${JOB_DIR}/${TOOL}_suffix.yml" "$CWL"

echo "── Verifying ${TOOL}_suffix outputs ──"
verify_nifti "${OUT_DIR}/${TOOL}_suffix/auto_tlrc_input_mni.nii"
verify_file "${OUT_DIR}/${TOOL}_suffix/auto_tlrc_input_mni.Xat.1D"
verify_log "${TOOL}_suffix"
