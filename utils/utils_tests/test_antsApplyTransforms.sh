#!/usr/bin/env bash
# Test: ANTs antsApplyTransforms (apply precomputed transforms to an image)
# Phase 3: generates a quick affine transform as prerequisite
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/../structural_mri_tests/_common.sh"

TOOL="antsApplyTransforms"
LIB="ants"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_ants_data
make_template "$CWL" "$TOOL"

# ── Prepare: generate quick affine via antsRegistration ──────
ANTS_AFFINE="${DERIVED_DIR}/ants_quick_0GenericAffine.mat"
if [[ ! -f "$ANTS_AFFINE" ]]; then
  echo "Generating ANTs affine transform (rigid, minimal iterations)..."
  docker_ants antsRegistration \
    -d 3 \
    --output "${DERIVED_DIR}/ants_quick_" \
    --metric "MI[$T1_RES,$T1_RES,1,32,Regular,0.25]" \
    --transform "Rigid[0.1]" \
    --convergence "[10,1e-6,5]" \
    --shrink-factors "1" \
    --smoothing-sigmas "0"
fi

# ── Test 1: Apply affine with Linear interpolation ───────────
cat > "${JOB_DIR}/${TOOL}_linear.yml" <<EOF
dimensionality: 3
input_image:
  class: File
  path: ${T1_RES}
reference_image:
  class: File
  path: ${T1_RES}
output_image: aat_linear_out.nii.gz
transforms:
  - class: File
    path: ${ANTS_AFFINE}
interpolation: Linear
EOF
run_tool "${TOOL}_linear" "${JOB_DIR}/${TOOL}_linear.yml" "$CWL"

# ── Test 2: Apply with NearestNeighbor (for labels) ──────────
cat > "${JOB_DIR}/${TOOL}_nn.yml" <<EOF
dimensionality: 3
input_image:
  class: File
  path: ${ANTS_SEGMENTATION}
reference_image:
  class: File
  path: ${T1_RES}
output_image: aat_nn_out.nii.gz
transforms:
  - class: File
    path: ${ANTS_AFFINE}
interpolation: NearestNeighbor
EOF
run_tool "${TOOL}_nn" "${JOB_DIR}/${TOOL}_nn.yml" "$CWL"

# ── Test 3: Apply the inverse of the affine, written as 16-bit integers ──
cat > "${JOB_DIR}/${TOOL}_inv.yml" <<EOF
dimensionality: 3
input_image:
  class: File
  path: ${T1_RES}
reference_image:
  class: File
  path: ${T1_RES}
output_image: aat_inv_out.nii.gz
transforms:
  - class: File
    path: ${ANTS_AFFINE}
invert_transforms: [true]
output_data_type: short
EOF
run_tool "${TOOL}_inv" "${JOB_DIR}/${TOOL}_inv.yml" "$CWL"

# ── Test 4: No transform given (identity): resample onto the reference ──
cat > "${JOB_DIR}/${TOOL}_identity.yml" <<EOF
dimensionality: 3
input_image:
  class: File
  path: ${T1W_2MM}
reference_image:
  class: File
  path: ${T1_RES}
output_image: aat_identity_out.nii.gz
EOF
run_tool "${TOOL}_identity" "${JOB_DIR}/${TOOL}_identity.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"

for t in linear nn inv identity; do
  dir="${OUT_DIR}/${TOOL}_${t}"
  echo "  --- variant: ${t} ---"
  verify_nifti "${dir}/aat_${t}_out.nii.gz"
  verify_log "${TOOL}_${t}"
done

# The command line cwltool ran is in each case's log.
grep -qF "$(basename "$ANTS_AFFINE"),1]" "${LOG_DIR}/${TOOL}_inv.log" \
  || die "inv: the transform was not passed as [file,1]"
grep -qx "    short \\\\" "${LOG_DIR}/${TOOL}_inv.log" \
  || die "inv: --output-data-type short was not passed"
grep -qx "    identity \\\\" "${LOG_DIR}/${TOOL}_identity.log" \
  || die "identity: --transform identity was not passed"
echo "  Arguments: [file,1], short and identity were passed as expected"
