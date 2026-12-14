#!/usr/bin/env bash
# Test: wb_command -metric-dilate (Dilate a Metric File)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_metric_dilate"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The input metric holds values from 1 to 2, and zero inside a cap around the
# pole. Dilation must fill the cap from its surroundings, so afterwards every
# vertex of the cap holds a value from 1 to 2.
echo "  Vertices with data before dilation: $(wb_stat -metric-stats "$WB_METRIC_CAP_ZERO" -reduce COUNT_NONZERO) of 642"

check_filled() {
  local metric="$1"
  verify_gifti "$metric"
  check_equal "vertices with data" "$(wb_stat -metric-stats "$metric" -reduce COUNT_NONZERO)" "642"
  check_range "smallest value in the cap" "$(wb_stat -metric-stats "$metric" -reduce MIN -roi "$WB_ROI_CAP")" 1 2
  check_range "largest value in the cap" "$(wb_stat -metric-stats "$metric" -reduce MAX -roi "$WB_ROI_CAP")" 1 2
}

# ── Test 1: weighted average (the default) ─────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
metric_in:
  class: File
  path: ${WB_METRIC_CAP_ZERO}
surface:
  class: File
  path: ${WB_SPHERE_L}
distance: 60
metric_out: dilated.func.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
check_filled "${dir}/dilated.func.gii"
verify_log "$TOOL"

# ── Test 2: nearest value, with the vertices to replace given as an ROI ──
cat > "${JOB_DIR}/${TOOL}_nearest.yml" <<EOF
metric_in:
  class: File
  path: ${WB_METRIC_CAP_ZERO}
surface:
  class: File
  path: ${WB_SPHERE_L}
distance: 60
metric_out: dilated_nearest.func.gii
bad_vertex_roi:
  class: File
  path: ${WB_ROI_CAP}
column: "1"
nearest: true
EOF

run_tool "${TOOL}_nearest" "${JOB_DIR}/${TOOL}_nearest.yml" "$CWL"

echo "── Verifying ${TOOL}_nearest outputs ──"
dir="${OUT_DIR}/${TOOL}_nearest"
check_filled "${dir}/dilated_nearest.func.gii"
verify_log "${TOOL}_nearest"

# ── Test 3: linear interpolation, given vertex areas and a data ROI ──
cat > "${JOB_DIR}/${TOOL}_linear.yml" <<EOF
metric_in:
  class: File
  path: ${WB_METRIC_CAP_ZERO}
surface:
  class: File
  path: ${WB_SPHERE_L}
distance: 60
metric_out: dilated_linear.func.gii
data_roi:
  class: File
  path: ${WB_ROI_UPPER}
linear: true
corrected_areas:
  class: File
  path: ${WB_VERTEX_AREAS_L}
EOF

run_tool "${TOOL}_linear" "${JOB_DIR}/${TOOL}_linear.yml" "$CWL"

echo "── Verifying ${TOOL}_linear outputs ──"
dir="${OUT_DIR}/${TOOL}_linear"
check_filled "${dir}/dilated_linear.func.gii"
verify_log "${TOOL}_linear"

# ── Test 4: another exponent, with the old cutoff ──────────────
cat > "${JOB_DIR}/${TOOL}_exponent.yml" <<EOF
metric_in:
  class: File
  path: ${WB_METRIC_CAP_ZERO}
surface:
  class: File
  path: ${WB_SPHERE_L}
distance: 60
metric_out: dilated_exponent.func.gii
exponent: 2
legacy_cutoff: true
EOF

run_tool "${TOOL}_exponent" "${JOB_DIR}/${TOOL}_exponent.yml" "$CWL"

echo "── Verifying ${TOOL}_exponent outputs ──"
dir="${OUT_DIR}/${TOOL}_exponent"
check_filled "${dir}/dilated_exponent.func.gii"
verify_log "${TOOL}_exponent"
