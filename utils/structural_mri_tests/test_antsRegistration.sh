#!/usr/bin/env bash
# Test: ANTs antsRegistration (General-purpose Registration)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="antsRegistration"
LIB="ants"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--preserve-environment ANTS_NUM_THREADS)
CWLTOOL_ARGS+=(--preserve-environment ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS)

prepare_ants_data

# Generate template for reference
make_template "$CWL" "$TOOL"

# Create job YAML — register brain-extracted MNI 2mm to downsampled T1
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
dimensionality: 3
output_prefix: "antsreg_"
fixed_image:
  class: File
  path: "${T1_RES}"
moving_image:
  class: File
  path: "${T1W_2MM_BRAIN}"
metric: "MI[{fixed},{moving},1,16,Regular,0.1]"
transform: "Rigid[0.1]"
convergence: "[20x10x0,1e-6,5]"
shrink_factors: "2x1x1"
smoothing_sigmas: "1x0x0vox"
use_float: true
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_nifti "${TOOL_OUT}/antsreg_Warped.nii.gz"
verify_nifti_optional "${TOOL_OUT}/antsreg_InverseWarped.nii.gz"
# forward_transforms: affine + optional warp
verify_mat "${TOOL_OUT}/antsreg_0GenericAffine.mat"
verify_nifti_optional "${TOOL_OUT}/antsreg_1Warp.nii.gz"
# inverse_transforms
verify_nifti_optional "${TOOL_OUT}/antsreg_1InverseWarp.nii.gz"
verify_log "$TOOL"

# ── Test 2: two stages (rigid, then affine), written as one composite transform ──
cat > "${JOB_DIR}/${TOOL}_stages.yml" <<EOF
dimensionality: 3
output_prefix: "antsreg2_"
fixed_image:
  class: File
  path: "${T1_RES}"
moving_image:
  class: File
  path: "${T1W_2MM_BRAIN}"
metric: "MI[{fixed},{moving},1,16,Regular,0.1]"
transform: "Rigid[0.1]"
convergence: "[20x10x0,1e-6,5]"
shrink_factors: "2x1x1"
smoothing_sigmas: "1x0x0vox"
additional_stages:
  - "--transform Affine[0.1] --metric MI[{fixed},{moving},1,16,Regular,0.1] --convergence [20x10,1e-6,5] --shrink-factors 2x1 --smoothing-sigmas 1x0vox"
initial_moving_transform_com: "1"
write_composite_transform: true
collapse_output_transforms: true
use_float: true
verbose: true
EOF

run_tool "${TOOL}_stages" "${JOB_DIR}/${TOOL}_stages.yml" "$CWL"

echo "── Verifying ${TOOL}_stages outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}_stages"

verify_nifti "${TOOL_OUT}/antsreg2_Warped.nii.gz"
# The composite transform and its inverse replace the per-stage files
verify_file "${TOOL_OUT}/antsreg2_Composite.h5"
verify_file "${TOOL_OUT}/antsreg2_InverseComposite.h5"
verify_log "${TOOL}_stages"

# Both stages ran, in the order given (antsRegistration's own log, verbose)
ANTS_LOG="${TOOL_OUT}/antsRegistration.log"
grep -q "Registration using 2 total stages" "$ANTS_LOG" \
  || die "stages: antsRegistration did not run two stages"
rigid_line="$(grep -n "Running Euler3DTransform registration" "$ANTS_LOG" | head -1 | cut -d: -f1)"
affine_line="$(grep -n "Running AffineTransform registration" "$ANTS_LOG" | head -1 | cut -d: -f1)"
[[ -n "$rigid_line" && -n "$affine_line" && "$rigid_line" -lt "$affine_line" ]] \
  || die "stages: the rigid stage did not run before the affine stage"
echo "  Stages: rigid, then affine"
