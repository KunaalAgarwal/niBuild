#!/usr/bin/env bash
# Test: wb_command -metric-math (Evaluate an Expression on Metric Files)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_metric_math"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# ── Test 1: one variable ───────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
expression: "x * 2"
output_metric: doubled.func.gii
var_name: x
var_metric:
  class: File
  path: ${WB_METRIC_L}
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/doubled.func.gii"
max_in="$(wb_stat -metric-stats "$WB_METRIC_L" -reduce MAX)"
max_out="$(wb_stat -metric-stats "${dir}/doubled.func.gii" -reduce MAX)"
ratio="$(awk -v a="$max_out" -v b="$max_in" 'BEGIN { if (b + 0 == 0) print ""; else printf "%.4f", a / b }')"
check_range "largest output value over largest input value" "$ratio" 1.999 2.001
verify_log "$TOOL"

# ── Test 2: two variables, each one column of a three-column metric ──
# The columns of the metric have the means 5, 3 and -2, so the first plus the
# third has the mean 3; any other pair of columns gives another number.
cat > "${JOB_DIR}/${TOOL}_columns.yml" <<EOF
expression: "x + y"
output_metric: sum.func.gii
var_name: x
var_metric:
  class: File
  path: ${WB_COORDS_MOVED}
var_column: "1"
var2_name: y
var2_metric:
  class: File
  path: ${WB_COORDS_MOVED}
var2_column: "3"
EOF

run_tool "${TOOL}_columns" "${JOB_DIR}/${TOOL}_columns.yml" "$CWL"

echo "── Verifying ${TOOL}_columns outputs ──"
dir="${OUT_DIR}/${TOOL}_columns"
verify_gifti "${dir}/sum.func.gii"
check_equal "columns" "$(wb_info_field "${dir}/sum.func.gii" "Number of Maps")" "1"
check_range "mean of column 1 plus column 3" "$(wb_stat -metric-stats "${dir}/sum.func.gii" -reduce MEAN)" 2.99 3.01
verify_log "${TOOL}_columns"

# ── Test 3: a one-column metric repeated over three columns ────
cat > "${JOB_DIR}/${TOOL}_repeat.yml" <<EOF
expression: "x * y"
output_metric: product.func.gii
var_name: x
var_metric:
  class: File
  path: ${WB_TS_METRIC_L}
var2_name: y
var2_metric:
  class: File
  path: ${WB_ROI_UPPER}
var2_repeat: true
fixnan: 0
EOF

run_tool "${TOOL}_repeat" "${JOB_DIR}/${TOOL}_repeat.yml" "$CWL"

echo "── Verifying ${TOOL}_repeat outputs ──"
dir="${OUT_DIR}/${TOOL}_repeat"
verify_gifti "${dir}/product.func.gii"
check_equal "columns" "$(wb_info_field "${dir}/product.func.gii" "Number of Maps")" "3"
check_equal "vertices with data" \
  "$(wb_stat -metric-stats "${dir}/product.func.gii" -reduce COUNT_NONZERO)" \
  "$(wb_stat -metric-stats "$WB_ROI_UPPER" -reduce COUNT_NONZERO)"
verify_log "${TOOL}_repeat"
