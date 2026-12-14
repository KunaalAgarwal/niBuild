#!/usr/bin/env bash
# Test: FreeSurfer mris_expand (Surface Expansion)
# Usage: test_mris_expand.sh [--rerun-passed]
#   MRIS_EXPAND_QUICK_ONLY=1 skips the thickness case (about 8 minutes).
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mris_expand"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_data

make_template "$CWL" "$TOOL"

SURF_DIR="${FS_SUBJECT_DIR}/surf"
for f in lh.white lh.thickness lh.pial lh.sphere; do
  [[ -f "${SURF_DIR}/${f}" ]] || die "Missing ${SURF_DIR}/${f}"
done

# Surface area as mris_info prints it
surface_area() {
  { docker_fs mris_info "$1" 2>&1 || true; } | { grep -iE '^surface area' || true; } \
    | { grep -oE '[0-9]+(\.[0-9]+)?' || true; } | head -n 1
}

white_vertices="$(fs_surface_vertices "${SURF_DIR}/lh.white")"
white_area="$(surface_area "${SURF_DIR}/lh.white")"
pial_area="$(surface_area "${SURF_DIR}/lh.pial")"
echo "  lh.white: ${white_vertices:-unknown} vertices, area ${white_area:-unknown}; lh.pial: area ${pial_area:-unknown}"

# ── Test 1: outward by a distance in mm ────────────────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
in_file:
  class: File
  path: "${SURF_DIR}/lh.white"
distance: 0.5
out_file: "lh.expanded"
smooth_averages: 2
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_surface "${dir}/lh.expanded"
check_equal "vertices" "$(fs_surface_vertices "${dir}/lh.expanded")" "$white_vertices"
verify_log "$TOOL"

if [[ "${MRIS_EXPAND_QUICK_ONLY:-0}" == "1" ]]; then
  echo "MRIS_EXPAND_QUICK_ONLY=1: skipping the thickness case"
  exit 0
fi

# ── Test 2: half of the cortical thickness (the mid-thickness surface) ──
# The tool reads the hemisphere's thickness, pial and sphere files; the wrapper
# places them next to the input surface.
cat > "${JOB_DIR}/${TOOL}_thickness.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
in_file:
  class: File
  path: "${SURF_DIR}/lh.white"
distance: 0.5
out_file: "lh.graymid"
thickness: true
thickness_file:
  class: File
  path: "${SURF_DIR}/lh.thickness"
pial_file:
  class: File
  path: "${SURF_DIR}/lh.pial"
sphere_file:
  class: File
  path: "${SURF_DIR}/lh.sphere"
EOF

run_tool "${TOOL}_thickness" "${JOB_DIR}/${TOOL}_thickness.yml" "$CWL"

echo "── Verifying ${TOOL}_thickness outputs ──"
dir="${OUT_DIR}/${TOOL}_thickness"
verify_surface "${dir}/lh.graymid"
check_equal "vertices" "$(fs_surface_vertices "${dir}/lh.graymid")" "$white_vertices"
# The mid-thickness surface lies between white and pial, and so does its area
mid_area="$(surface_area "${dir}/lh.graymid")"
check_range "area of the mid-thickness surface" "$mid_area" "$white_area" "$pial_area"
verify_log "${TOOL}_thickness"
