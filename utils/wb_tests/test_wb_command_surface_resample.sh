#!/usr/bin/env bash
# Test: wb_command -surface-resample (Resample a Surface to Another Mesh)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_surface_resample"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The surface is a small sphere (radius 6 mm around 9, 9, 9) on the 642-vertex
# mesh. On the 162-vertex mesh it must keep its place: x from about 3 to 15.

check_resampled() {
  local surf="$1"
  verify_gifti "$surf"
  check_equal "vertices" "$(wb_info_field "$surf" "Number of Vertices")" "162"
  check_range "smallest x" "$(wb_info_field "$surf" "X-minimum")" 2.8 3.4
  check_range "largest x" "$(wb_info_field "$surf" "X-maximum")" 14.6 15.2
}

# ── Test 1: barycentric ────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
surface_in:
  class: File
  path: ${WB_SPHERE_IN_VOL}
current_sphere:
  class: File
  path: ${WB_SPHERE_L}
new_sphere:
  class: File
  path: ${WB_SPHERE_162}
method: BARYCENTRIC
surface_out: resampled.surf.gii
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
check_resampled "${dir}/resampled.surf.gii"
verify_log "$TOOL"

# ── Test 2: area-corrected, with surfaces for the vertex areas ──
cat > "${JOB_DIR}/${TOOL}_area_surfs.yml" <<EOF
surface_in:
  class: File
  path: ${WB_SPHERE_IN_VOL}
current_sphere:
  class: File
  path: ${WB_SPHERE_L}
new_sphere:
  class: File
  path: ${WB_SPHERE_162}
method: ADAP_BARY_AREA
surface_out: resampled_adap.surf.gii
area_surfs_current:
  class: File
  path: ${WB_SPHERE_L}
area_surfs_new:
  class: File
  path: ${WB_SPHERE_162}
EOF

run_tool "${TOOL}_area_surfs" "${JOB_DIR}/${TOOL}_area_surfs.yml" "$CWL"

echo "── Verifying ${TOOL}_area_surfs outputs ──"
dir="${OUT_DIR}/${TOOL}_area_surfs"
check_resampled "${dir}/resampled_adap.surf.gii"
verify_log "${TOOL}_area_surfs"

# ── Test 3: area-corrected, with vertex area metrics ───────────
cat > "${JOB_DIR}/${TOOL}_area_metrics.yml" <<EOF
surface_in:
  class: File
  path: ${WB_SPHERE_IN_VOL}
current_sphere:
  class: File
  path: ${WB_SPHERE_L}
new_sphere:
  class: File
  path: ${WB_SPHERE_162}
method: ADAP_BARY_AREA
surface_out: resampled_metrics.surf.gii
area_metrics_current:
  class: File
  path: ${WB_VERTEX_AREAS_L}
area_metrics_new:
  class: File
  path: ${WB_VERTEX_AREAS_162}
EOF

run_tool "${TOOL}_area_metrics" "${JOB_DIR}/${TOOL}_area_metrics.yml" "$CWL"

echo "── Verifying ${TOOL}_area_metrics outputs ──"
dir="${OUT_DIR}/${TOOL}_area_metrics"
check_resampled "${dir}/resampled_metrics.surf.gii"
verify_log "${TOOL}_area_metrics"
