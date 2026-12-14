#!/usr/bin/env bash
# Test: wb_command -volume-to-surface-mapping (Map a Volume onto a Surface)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_volume_to_surface_mapping"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The volume holds the x coordinate (in mm) of each voxel, and the surface is a
# small sphere inside it. A correct mapping therefore gives every vertex its
# own x coordinate, which the checks below compare against.

# largest_difference METRIC: largest |mapped value - x coordinate of the vertex|
largest_difference() {
  local metric="$1"
  docker_wb wb_command -metric-math 'abs(m - x)' "${metric%.func.gii}_check.func.gii" \
    -var m "$metric" -var x "$WB_COORDS_IN_VOL" -column 1 > "${LOG_DIR}/${TOOL}_check.log" 2>&1 || true
  wb_stat -metric-stats "${metric%.func.gii}_check.func.gii" -reduce MAX
}

# ── Test 1: trilinear (exact for a volume that changes linearly) ──
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
volume_file:
  class: File
  path: ${WB_XCOORD_VOL}
surface:
  class: File
  path: ${WB_SPHERE_IN_VOL}
metric_out: mapped.func.gii
trilinear: true
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/mapped.func.gii"
check_equal "vertices" "$(wb_info_field "${dir}/mapped.func.gii" "Number of Vertices")" "642"
check_range "largest difference to the x coordinate (mm)" "$(largest_difference "${dir}/mapped.func.gii")" 0 0.001
verify_log "$TOOL"

# ── Test 2: cubic ──────────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}_cubic.yml" <<EOF
volume_file:
  class: File
  path: ${WB_XCOORD_VOL}
surface:
  class: File
  path: ${WB_SPHERE_IN_VOL}
metric_out: mapped_cubic.func.gii
cubic: true
EOF

run_tool "${TOOL}_cubic" "${JOB_DIR}/${TOOL}_cubic.yml" "$CWL"

echo "── Verifying ${TOOL}_cubic outputs ──"
dir="${OUT_DIR}/${TOOL}_cubic"
verify_gifti "${dir}/mapped_cubic.func.gii"
check_range "largest difference to the x coordinate (mm)" \
  "$(largest_difference "${dir}/mapped_cubic.func.gii")" 0 0.2
verify_log "${TOOL}_cubic"

# ── Test 3: enclosing voxel, one subvolume of a 4D volume ──────
cat > "${JOB_DIR}/${TOOL}_enclosing.yml" <<EOF
volume_file:
  class: File
  path: ${WB_TINY_VOL}
surface:
  class: File
  path: ${WB_SPHERE_IN_VOL}
metric_out: mapped_enclosing.func.gii
enclosing: true
subvol: "2"
EOF

run_tool "${TOOL}_enclosing" "${JOB_DIR}/${TOOL}_enclosing.yml" "$CWL"

echo "── Verifying ${TOOL}_enclosing outputs ──"
dir="${OUT_DIR}/${TOOL}_enclosing"
verify_gifti "${dir}/mapped_enclosing.func.gii"
# The volume has three subvolumes; one was selected
check_equal "columns" "$(wb_info_field "${dir}/mapped_enclosing.func.gii" "Number of Maps")" "1"
check_equal "vertices" "$(wb_info_field "${dir}/mapped_enclosing.func.gii" "Number of Vertices")" "642"
verify_log "${TOOL}_enclosing"

# ── Test 4: ribbon-constrained, with a volume ROI ──────────────
# The ribbon runs from the 4 mm sphere to the 7 mm sphere, so each vertex
# averages voxels around it: close to its x coordinate, within one voxel (2 mm).
cat > "${JOB_DIR}/${TOOL}_ribbon.yml" <<EOF
volume_file:
  class: File
  path: ${WB_XCOORD_VOL}
surface:
  class: File
  path: ${WB_SPHERE_IN_VOL}
metric_out: mapped_ribbon.func.gii
ribbon_inner_surf:
  class: File
  path: ${WB_SPHERE_INNER}
ribbon_outer_surf:
  class: File
  path: ${WB_SPHERE_OUTER}
ribbon_volume_roi:
  class: File
  path: ${WB_ROI_VOL}
ribbon_voxel_subdiv: 2
EOF

run_tool "${TOOL}_ribbon" "${JOB_DIR}/${TOOL}_ribbon.yml" "$CWL"

echo "── Verifying ${TOOL}_ribbon outputs ──"
dir="${OUT_DIR}/${TOOL}_ribbon"
verify_gifti "${dir}/mapped_ribbon.func.gii"
check_equal "vertices with data" \
  "$(wb_stat -metric-stats "${dir}/mapped_ribbon.func.gii" -reduce COUNT_NONZERO)" "642"
check_range "largest difference to the x coordinate (mm)" \
  "$(largest_difference "${dir}/mapped_ribbon.func.gii")" 0 2
verify_log "${TOOL}_ribbon"
