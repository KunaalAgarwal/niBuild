#!/usr/bin/env bash
# Test: wb_command -metric-remove-islands (Remove Islands from an ROI Metric)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_metric_remove_islands"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The input ROI is a band around the sphere plus a separate cap at the pole.
# Removing islands must leave the band alone: the ROI minus the cap.
roi_vertices="$(wb_stat -metric-stats "$WB_ROI_ISLAND" -reduce COUNT_NONZERO)"
cap_vertices="$(wb_stat -metric-stats "$WB_ROI_CAP" -reduce COUNT_NONZERO)"
band_vertices="$(( roi_vertices - cap_vertices ))"
echo "  ROI vertices: ${roi_vertices}; in the cap: ${cap_vertices}; in the band: ${band_vertices}"

# ── Test 1: defaults ───────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
surface:
  class: File
  path: ${WB_SPHERE_L}
metric_in:
  class: File
  path: ${WB_ROI_ISLAND}
metric_out: no_islands.func.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/no_islands.func.gii"
check_equal "ROI vertices left" \
  "$(wb_stat -metric-stats "${dir}/no_islands.func.gii" -reduce COUNT_NONZERO)" "$band_vertices"
check_equal "ROI vertices left in the cap" \
  "$(wb_stat -metric-stats "${dir}/no_islands.func.gii" -reduce COUNT_NONZERO -roi "$WB_ROI_CAP")" "0"
verify_log "$TOOL"

# ── Test 2: vertex areas given as a metric ─────────────────────
cat > "${JOB_DIR}/${TOOL}_areas.yml" <<EOF
surface:
  class: File
  path: ${WB_SPHERE_L}
metric_in:
  class: File
  path: ${WB_ROI_ISLAND}
metric_out: no_islands_areas.func.gii
corrected_areas:
  class: File
  path: ${WB_VERTEX_AREAS_L}
EOF

run_tool "${TOOL}_areas" "${JOB_DIR}/${TOOL}_areas.yml" "$CWL"

echo "── Verifying ${TOOL}_areas outputs ──"
dir="${OUT_DIR}/${TOOL}_areas"
verify_gifti "${dir}/no_islands_areas.func.gii"
check_equal "ROI vertices left" \
  "$(wb_stat -metric-stats "${dir}/no_islands_areas.func.gii" -reduce COUNT_NONZERO)" "$band_vertices"
verify_log "${TOOL}_areas"
