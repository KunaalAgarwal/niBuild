#!/usr/bin/env bash
# Test: ANTs antsAI (Initial Linear Alignment)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="antsAI"
LIB="ants"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_ants_data

make_template "$CWL" "$TOOL"

# The moving image is the fixed image turned by 10 degrees and shifted by 4 mm.
KNOWN_TRANSFORM="${DERIVED_DIR}/antsai_known_transform.txt"
T1_MOVED="${DERIVED_DIR}/t1_${RES_MM}mm_moved.nii.gz"
if [[ ! -f "$KNOWN_TRANSFORM" ]]; then
  cat > "$KNOWN_TRANSFORM" <<EOF
#Insight Transform File V1.0
#Transform 0
Transform: AffineTransform_double_3_3
Parameters: 0.984808 -0.173648 0 0.173648 0.984808 0 0 0 1 4 0 0
FixedParameters: 0 0 0
EOF
fi
if [[ ! -f "$T1_MOVED" ]]; then
  docker_ants antsApplyTransforms -d 3 -i "$T1_RES" -r "$T1_RES" -t "$KNOWN_TRANSFORM" -o "$T1_MOVED" \
    > "${LOG_DIR}/${TOOL}_prepare.log" 2>&1 || die "could not make the moved image (see ${LOG_DIR}/${TOOL}_prepare.log)"
fi

# Mean squared difference between the fixed image and another image on its grid
mean_squares() {
  { docker_ants MeasureImageSimilarity -d 3 -m "MeanSquares[${T1_RES},$1]" 2>&1 || true; } \
    | { grep -E '^-?[0-9][0-9.eE+-]*$' || true; } | tail -n 1
}

# A good alignment brings the moving image back onto the fixed one, so the mean
# squared difference must drop below what it is before.
before="$(mean_squares "$T1_MOVED")"
echo "  Mean squared difference before alignment: ${before:-unknown}"

check_alignment() {
  local transform="$1"
  local aligned="${transform%.mat}_applied.nii.gz"
  docker_ants antsApplyTransforms -d 3 -i "$T1_MOVED" -r "$T1_RES" -t "$transform" -o "$aligned" \
    > "${LOG_DIR}/${TOOL}_check.log" 2>&1 || true
  check_less "mean squared difference after alignment" "$(mean_squares "$aligned")" "$before"
}

# ── Test 1: rigid search with masks for both images ────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
dimensionality: 3
output_transform: "antsai_rigid.mat"
fixed_image:
  class: File
  path: "${T1_RES}"
moving_image:
  class: File
  path: "${T1_MOVED}"
metric: "Mattes[{fixed},{moving},32,Regular,0.25]"
transform: "Rigid[0.1]"
search_factor: "[20,0.12]"
convergence: "[10,1e-6,10]"
fixed_mask:
  class: File
  path: "${ANTS_MASK}"
moving_mask:
  class: File
  path: "${ANTS_MASK}"
random_seed: 1
verbose: true
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/antsai_rigid.mat"
check_alignment "${dir}/antsai_rigid.mat"
verify_log "$TOOL"

# ── Test 2: affine, principal axes, a translation grid, one mask ──
# The search stays small: 27 rotations times 27 translations. A plain "20" as the
# search factor covers the full circle (5832 rotations) and runs for over ten minutes.
cat > "${JOB_DIR}/${TOOL}_affine.yml" <<EOF
dimensionality: 3
output_transform: "antsai_affine.mat"
fixed_image:
  class: File
  path: "${T1_RES}"
moving_image:
  class: File
  path: "${T1_MOVED}"
metric: "Mattes[{fixed},{moving},32,Regular,0.25]"
transform: "Affine[0.1]"
search_factor: "[20,0.06]"
convergence: "10"
principal_axes: "1"
local_search: "[10,1x1x1]"
fixed_mask:
  class: File
  path: "${ANTS_MASK}"
random_seed: 1
verbose: false
EOF

run_tool "${TOOL}_affine" "${JOB_DIR}/${TOOL}_affine.yml" "$CWL"

echo "── Verifying ${TOOL}_affine outputs ──"
dir="${OUT_DIR}/${TOOL}_affine"
verify_file "${dir}/antsai_affine.mat"
check_alignment "${dir}/antsai_affine.mat"
verify_log "${TOOL}_affine"
