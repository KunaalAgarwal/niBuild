#!/usr/bin/env bash
# Test: ANTs antsRegistrationSyNQuick (Quick SyN Registration)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="antsRegistrationSyNQuick"
LIB="ants"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment ANTS_NUM_THREADS)
CWLTOOL_ARGS+=(--preserve-environment ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS)

prepare_ants_fmri_data

make_template "$CWL" "$TOOL"

# Self-registration with rigid transform for speed
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
dimensionality: 3
fixed_image:
  class: File
  path: "${T1_RES}"
moving_image:
  class: File
  path: "${T1_RES}"
output_prefix: "synquick_"
transform_type: "r"
num_threads: 1
precision: "f"
reproducible: true
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_nifti "${TOOL_OUT}/synquick_Warped.nii.gz"
verify_nifti_optional "${TOOL_OUT}/synquick_InverseWarped.nii.gz"
verify_mat "${TOOL_OUT}/synquick_0GenericAffine.mat"
verify_nifti_optional "${TOOL_OUT}/synquick_1Warp.nii.gz"
verify_nifti_optional "${TOOL_OUT}/synquick_1InverseWarp.nii.gz"
verify_log "$TOOL"

# ── Test 2: on/off inputs set to false; transforms kept separate ──
sed -e 's|^output_prefix: "synquick_"$|output_prefix: "synsep_"|' \
    -e 's|^transform_type: "r"$|transform_type: "a"|' \
    -e 's|^reproducible: true$|reproducible: false\nhistogram_matching: false\ncollapse_transforms: false|' \
    "${JOB_DIR}/${TOOL}.yml" > "${JOB_DIR}/${TOOL}_separate.yml"

run_tool "${TOOL}_separate" "${JOB_DIR}/${TOOL}_separate.yml" "$CWL"

echo "── Verifying ${TOOL}_separate outputs ──"
SEP_OUT="${OUT_DIR}/${TOOL}_separate"

verify_nifti "${SEP_OUT}/synsep_Warped.nii.gz"
verify_file "${SEP_OUT}/synsep_1Rigid.mat"
verify_file "${SEP_OUT}/synsep_2Affine.mat"
# false must reach the tool as 0: not left out, and not sent as 1
grep -q -- "--collapse-output-transforms 0" "${SEP_OUT}/antsRegistrationSyNQuick.log" \
  || die "separate: collapse_transforms false did not reach antsRegistration as 0"
grep -q -- "--use-histogram-matching 0" "${SEP_OUT}/antsRegistrationSyNQuick.log" \
  || die "separate: histogram_matching false did not reach antsRegistration as 0"
echo "  Flags reached the tool: --collapse-output-transforms 0, --use-histogram-matching 0"
verify_log "${TOOL}_separate"
