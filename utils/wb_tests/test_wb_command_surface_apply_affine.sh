#!/usr/bin/env bash
# Test: wb_command -surface-apply-affine (Apply an Affine to a Surface)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_surface_apply_affine"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The input sphere spans -100 to 100 mm on every axis.

# ── Test 1: a shift of 9 mm along every axis ───────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
surface_in:
  class: File
  path: ${WB_SPHERE_L}
affine_file:
  class: File
  path: ${WB_AFFINE_SHIFT}
surface_out: shifted.surf.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/shifted.surf.gii"
check_equal "vertices" "$(wb_info_field "${dir}/shifted.surf.gii" "Number of Vertices")" "642"
check_range "smallest x" "$(wb_info_field "${dir}/shifted.surf.gii" "X-minimum")" -91.01 -90.99
check_range "largest x" "$(wb_info_field "${dir}/shifted.surf.gii" "X-maximum")" 108.99 109.01
verify_log "$TOOL"

# ── Test 2: a FLIRT matrix (4 mm along y), with its source and target volumes ──
cat > "${JOB_DIR}/${TOOL}_flirt.yml" <<EOF
surface_in:
  class: File
  path: ${WB_SPHERE_L}
affine_file:
  class: File
  path: ${WB_AFFINE_FLIRT_Y4}
surface_out: shifted_flirt.surf.gii
flirt_source_volume:
  class: File
  path: ${WB_TINY_VOL}
flirt_target_volume:
  class: File
  path: ${WB_TINY_VOL}
EOF

run_tool "${TOOL}_flirt" "${JOB_DIR}/${TOOL}_flirt.yml" "$CWL"

echo "── Verifying ${TOOL}_flirt outputs ──"
dir="${OUT_DIR}/${TOOL}_flirt"
verify_gifti "${dir}/shifted_flirt.surf.gii"
check_range "smallest y" "$(wb_info_field "${dir}/shifted_flirt.surf.gii" "Y-minimum")" -96.01 -95.99
check_range "largest y" "$(wb_info_field "${dir}/shifted_flirt.surf.gii" "Y-maximum")" 103.99 104.01
check_range "smallest x (not moved)" "$(wb_info_field "${dir}/shifted_flirt.surf.gii" "X-minimum")" -100.01 -99.99
verify_log "${TOOL}_flirt"
