#!/usr/bin/env bash
# Test: wb_command -surface-modify-sphere (Change the Radius of a Sphere)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_surface_modify_sphere"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# ── Test 1: a centred sphere of radius 100 becomes radius 50 ───
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
sphere_in:
  class: File
  path: ${WB_SPHERE_L}
radius: 50
sphere_out: radius50.surf.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_gifti "${dir}/radius50.surf.gii"
check_range "radius" "$(wb_info_field "${dir}/radius50.surf.gii" "Spherical Radius")" 49.99 50.01
check_range "smallest x" "$(wb_info_field "${dir}/radius50.surf.gii" "X-minimum")" -50.01 -49.99
check_range "largest x" "$(wb_info_field "${dir}/radius50.surf.gii" "X-maximum")" 49.99 50.01
verify_log "$TOOL"

# ── Test 2: a sphere that is off centre, recentred ─────────────
# The input has its centre at (5, 3, -2); with recenter the result sits on the origin.
cat > "${JOB_DIR}/${TOOL}_recenter.yml" <<EOF
sphere_in:
  class: File
  path: ${WB_SPHERE_MOVED}
radius: 20
sphere_out: radius20.surf.gii
recenter: true
EOF

run_tool "${TOOL}_recenter" "${JOB_DIR}/${TOOL}_recenter.yml" "$CWL"

echo "── Verifying ${TOOL}_recenter outputs ──"
dir="${OUT_DIR}/${TOOL}_recenter"
verify_gifti "${dir}/radius20.surf.gii"
check_range "radius" "$(wb_info_field "${dir}/radius20.surf.gii" "Spherical Radius")" 19.99 20.01
check_range "smallest x" "$(wb_info_field "${dir}/radius20.surf.gii" "X-minimum")" -20.01 -19.99
check_range "largest x" "$(wb_info_field "${dir}/radius20.surf.gii" "X-maximum")" 19.99 20.01
verify_log "${TOOL}_recenter"
