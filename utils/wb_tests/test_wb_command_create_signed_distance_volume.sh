#!/usr/bin/env bash
# Test: wb_command -create-signed-distance-volume (Signed Distance Volume)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_create_signed_distance_volume"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The surface is a sphere of radius 6 mm around (9, 9, 9) inside a 2 mm grid:
# the voxel next to its centre lies about 4.2 mm inside (negative values), and
# the far corners lie about 9.6 mm outside.

# ── Test 1: defaults ───────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
surface:
  class: File
  path: ${WB_SPHERE_IN_VOL}
reference_volume:
  class: File
  path: ${WB_TINY_VOL}
output_volume: signed_distance.nii.gz
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/signed_distance.nii.gz"
check_range "deepest value" "$(wb_stat -volume-stats "${dir}/signed_distance.nii.gz" -reduce MIN)" -4.6 -3.9
check_range "farthest value" "$(wb_stat -volume-stats "${dir}/signed_distance.nii.gz" -reduce MAX)" 9 10.2
verify_log "$TOOL"

# ── Test 2: each winding method, with limits, a fill value and the ROI output ──
for winding in EVEN_ODD NEGATIVE NONZERO NORMALS; do
  name="${TOOL}_${winding}"
  cat > "${JOB_DIR}/${name}.yml" <<EOF
surface:
  class: File
  path: ${WB_SPHERE_IN_VOL}
reference_volume:
  class: File
  path: ${WB_TINY_VOL}
output_volume: signed_distance.nii.gz
roi_out: computed_roi.nii.gz
fill_value: 99
exact_limit: 3
approx_limit: 6
approx_neighborhood: 2
winding: ${winding}
EOF

  run_tool "$name" "${JOB_DIR}/${name}.yml" "$CWL"

  echo "── Verifying ${name} outputs ──"
  dir="${OUT_DIR}/${name}"
  verify_file "${dir}/signed_distance.nii.gz"
  verify_file "${dir}/computed_roi.nii.gz"
  check_range "deepest value" "$(wb_stat -volume-stats "${dir}/signed_distance.nii.gz" -reduce MIN)" -4.6 -3.9
  # Voxels farther than approx_limit from the surface hold the fill value
  check_range "fill value" "$(wb_stat -volume-stats "${dir}/signed_distance.nii.gz" -reduce MAX)" 99 99
  check_range "voxels with a computed value" \
    "$(wb_stat -volume-stats "${dir}/computed_roi.nii.gz" -reduce COUNT_NONZERO)" 1 999
  verify_log "$name"
done
