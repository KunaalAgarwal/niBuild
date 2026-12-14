#!/usr/bin/env bash
# Test: wb_command -metric-mask (Mask a Metric File)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_metric_mask"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The metric is non-zero everywhere, so after masking the vertices with data
# are exactly the vertices of the mask.
mask_vertices="$(wb_stat -metric-stats "$WB_ROI_UPPER" -reduce COUNT_NONZERO)"

# ── Test 1: all columns ────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
metric_in:
  class: File
  path: ${WB_TS_METRIC_L}
mask:
  class: File
  path: ${WB_ROI_UPPER}
metric_out: masked.func.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/masked.func.gii"
check_equal "columns" "$(wb_info_field "${dir}/masked.func.gii" "Number of Maps")" "3"
check_equal "vertices with data" \
  "$(wb_stat -metric-stats "${dir}/masked.func.gii" -reduce COUNT_NONZERO)" "$mask_vertices"
verify_log "$TOOL"

# ── Test 2: one column ─────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}_column.yml" <<EOF
metric_in:
  class: File
  path: ${WB_TS_METRIC_L}
mask:
  class: File
  path: ${WB_ROI_UPPER}
metric_out: masked_column.func.gii
column: "2"
EOF

run_tool "${TOOL}_column" "${JOB_DIR}/${TOOL}_column.yml" "$CWL"

echo "── Verifying ${TOOL}_column outputs ──"
dir="${OUT_DIR}/${TOOL}_column"
verify_gifti "${dir}/masked_column.func.gii"
check_equal "columns" "$(wb_info_field "${dir}/masked_column.func.gii" "Number of Maps")" "1"
check_equal "vertices with data" \
  "$(wb_stat -metric-stats "${dir}/masked_column.func.gii" -reduce COUNT_NONZERO)" "$mask_vertices"
verify_log "${TOOL}_column"
