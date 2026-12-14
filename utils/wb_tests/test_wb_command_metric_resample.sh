#!/usr/bin/env bash
# Test: wb_command -metric-resample (Resample a Metric to Another Mesh)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_metric_resample"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# ── Test 1: barycentric ────────────────────────────────────────
# The metric holds the x, y, z coordinates of the 642-vertex sphere. Resampled
# to the 162-vertex sphere it must match that sphere's own coordinates.
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
metric_in:
  class: File
  path: ${WB_COORDS_L}
current_sphere:
  class: File
  path: ${WB_SPHERE_L}
new_sphere:
  class: File
  path: ${WB_SPHERE_162}
method: BARYCENTRIC
metric_out: resampled.func.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/resampled.func.gii"
check_equal "vertices" "$(wb_info_field "${dir}/resampled.func.gii" "Number of Vertices")" "162"
check_equal "columns" "$(wb_info_field "${dir}/resampled.func.gii" "Number of Maps")" "3"
docker_wb wb_command -metric-math 'abs(a - b)' "${dir}/check_difference.func.gii" \
  -var a "${dir}/resampled.func.gii" -var b "$WB_COORDS_162" > "${LOG_DIR}/${TOOL}_check.log" 2>&1
check_range "largest difference to the new sphere's coordinates (mm)" \
  "$(wb_stat -metric-stats "${dir}/check_difference.func.gii" -reduce MAX)" 0 1
verify_log "$TOOL"

# ── Test 2: area-corrected, with surfaces for the vertex areas ──
cat > "${JOB_DIR}/${TOOL}_area_surfs.yml" <<EOF
metric_in:
  class: File
  path: ${WB_METRIC_L}
current_sphere:
  class: File
  path: ${WB_SPHERE_L}
new_sphere:
  class: File
  path: ${WB_SPHERE_162}
method: ADAP_BARY_AREA
metric_out: resampled_adap.func.gii
area_surfs_current:
  class: File
  path: ${WB_SPHERE_L}
area_surfs_new:
  class: File
  path: ${WB_SPHERE_162}
valid_roi_out: valid_roi.func.gii
EOF

run_tool "${TOOL}_area_surfs" "${JOB_DIR}/${TOOL}_area_surfs.yml" "$CWL"

echo "── Verifying ${TOOL}_area_surfs outputs ──"
dir="${OUT_DIR}/${TOOL}_area_surfs"
verify_gifti "${dir}/resampled_adap.func.gii"
verify_gifti "${dir}/valid_roi.func.gii"
check_equal "vertices" "$(wb_info_field "${dir}/resampled_adap.func.gii" "Number of Vertices")" "162"
check_equal "vertices that received data" \
  "$(wb_stat -metric-stats "${dir}/valid_roi.func.gii" -reduce COUNT_NONZERO)" "162"
# Averages of values from 0 to 1 stay inside that range
check_range "smallest value" "$(wb_stat -metric-stats "${dir}/resampled_adap.func.gii" -reduce MIN)" 0 1
check_range "largest value" "$(wb_stat -metric-stats "${dir}/resampled_adap.func.gii" -reduce MAX)" 0 1
verify_log "${TOOL}_area_surfs"

# ── Test 3: area-corrected with area metrics, an input ROI, largest weight only ──
cat > "${JOB_DIR}/${TOOL}_area_metrics.yml" <<EOF
metric_in:
  class: File
  path: ${WB_METRIC_L}
current_sphere:
  class: File
  path: ${WB_SPHERE_L}
new_sphere:
  class: File
  path: ${WB_SPHERE_162}
method: ADAP_BARY_AREA
metric_out: resampled_roi.func.gii
area_metrics_current:
  class: File
  path: ${WB_VERTEX_AREAS_L}
area_metrics_new:
  class: File
  path: ${WB_VERTEX_AREAS_162}
current_roi:
  class: File
  path: ${WB_ROI_UPPER}
valid_roi_out: valid_roi.func.gii
largest: true
EOF

run_tool "${TOOL}_area_metrics" "${JOB_DIR}/${TOOL}_area_metrics.yml" "$CWL"

echo "── Verifying ${TOOL}_area_metrics outputs ──"
dir="${OUT_DIR}/${TOOL}_area_metrics"
verify_gifti "${dir}/resampled_roi.func.gii"
verify_gifti "${dir}/valid_roi.func.gii"
check_equal "vertices" "$(wb_info_field "${dir}/resampled_roi.func.gii" "Number of Vertices")" "162"
# The input ROI is the upper half of the sphere: about half of the 162 vertices get data
check_range "vertices that received data" \
  "$(wb_stat -metric-stats "${dir}/valid_roi.func.gii" -reduce COUNT_NONZERO)" 60 120
verify_log "${TOOL}_area_metrics"
