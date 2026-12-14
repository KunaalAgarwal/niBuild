#!/usr/bin/env bash
# Test: wb_command -cifti-create-dense-scalar (CIFTI Dense Scalar Creation)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_cifti_create_dense_scalar"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# ── Test 1: one map on both hemispheres ────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
cifti_out: test.dscalar.nii
left_metric:
  class: File
  path: ${WB_METRIC_L}
right_metric:
  class: File
  path: ${WB_METRIC_R}
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_cifti "${dir}/test.dscalar.nii"
# 642 vertices per hemisphere
check_equal "rows" "$(wb_info_field "${dir}/test.dscalar.nii" "Number of Rows")" "1284"
check_equal "maps" "$(wb_info_field "${dir}/test.dscalar.nii" "Number of Maps")" "1"
verify_log "$TOOL"

# ── Test 2: a volume with its structure labels, and a surface ROI ──
cat > "${JOB_DIR}/${TOOL}_volume.yml" <<EOF
cifti_out: test_volume.dscalar.nii
volume_data:
  class: File
  path: ${WB_TINY_VOL}
volume_structure_label:
  class: File
  path: ${WB_STRUCT_LABEL_VOL}
left_metric:
  class: File
  path: ${WB_TS_METRIC_L}
roi_left:
  class: File
  path: ${WB_ROI_UPPER}
EOF

run_tool "${TOOL}_volume" "${JOB_DIR}/${TOOL}_volume.yml" "$CWL"

echo "── Verifying ${TOOL}_volume outputs ──"
dir="${OUT_DIR}/${TOOL}_volume"
verify_cifti "${dir}/test_volume.dscalar.nii"
# Rows: the vertices inside the ROI plus the 1000 voxels. Maps: one per subvolume.
roi_vertices="$(wb_stat -metric-stats "$WB_ROI_UPPER" -reduce COUNT_NONZERO)"
check_equal "rows" "$(wb_info_field "${dir}/test_volume.dscalar.nii" "Number of Rows")" "$(( roi_vertices + 1000 ))"
check_equal "maps" "$(wb_info_field "${dir}/test_volume.dscalar.nii" "Number of Maps")" "3"
verify_log "${TOOL}_volume"
