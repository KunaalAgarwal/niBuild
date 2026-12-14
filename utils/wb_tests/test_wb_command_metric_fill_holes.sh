#!/usr/bin/env bash
# Test: wb_command -metric-fill-holes (Fill Holes in an ROI Metric)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_metric_fill_holes"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The input ROI is the upper half of the sphere with a hole at the pole.
# Filling the hole must give exactly the upper half.
upper_vertices="$(wb_stat -metric-stats "$WB_ROI_UPPER" -reduce COUNT_NONZERO)"
echo "  ROI vertices before filling: $(wb_stat -metric-stats "$WB_ROI_HOLE" -reduce COUNT_NONZERO); upper half: ${upper_vertices}"

# ── Test 1: defaults ───────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
surface:
  class: File
  path: ${WB_SPHERE_L}
metric_in:
  class: File
  path: ${WB_ROI_HOLE}
metric_out: filled.func.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/filled.func.gii"
check_equal "ROI vertices after filling" \
  "$(wb_stat -metric-stats "${dir}/filled.func.gii" -reduce COUNT_NONZERO)" "$upper_vertices"
verify_log "$TOOL"

# ── Test 2: vertex areas given as a metric ─────────────────────
cat > "${JOB_DIR}/${TOOL}_areas.yml" <<EOF
surface:
  class: File
  path: ${WB_SPHERE_L}
metric_in:
  class: File
  path: ${WB_ROI_HOLE}
metric_out: filled_areas.func.gii
corrected_areas:
  class: File
  path: ${WB_VERTEX_AREAS_L}
EOF

run_tool "${TOOL}_areas" "${JOB_DIR}/${TOOL}_areas.yml" "$CWL"

echo "── Verifying ${TOOL}_areas outputs ──"
dir="${OUT_DIR}/${TOOL}_areas"
verify_gifti "${dir}/filled_areas.func.gii"
check_equal "ROI vertices after filling" \
  "$(wb_stat -metric-stats "${dir}/filled_areas.func.gii" -reduce COUNT_NONZERO)" "$upper_vertices"
verify_log "${TOOL}_areas"
