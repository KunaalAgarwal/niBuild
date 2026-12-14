#!/usr/bin/env bash
# Test: FreeSurfer mri_vol2vol (Volume-to-Volume Resampling)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mri_vol2vol"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_small_volumes

make_template "$CWL" "$TOOL"

BRAIN_MGZ="${FS_SUBJECT_DIR}/mri/brain.mgz"
[[ -f "$BRAIN_MGZ" ]] || die "Missing ${BRAIN_MGZ}"

# ── Test 1: a 256-voxel volume onto a 64-voxel grid, by header geometry ──
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
mov:
  class: File
  path: "${BRAIN_MGZ}"
targ:
  class: File
  path: "${FS_SMALL_BRAIN}"
o: "brain_on_small_grid.mgz"
regheader: true
reg_final: "final_reg.dat"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_mgz "${dir}/brain_on_small_grid.mgz"
check_equal "size" "$(fs_volume_dims "${dir}/brain_on_small_grid.mgz")" "64 64 64 1"
verify_file "${dir}/final_reg.dat"
verify_log "$TOOL"

# ── Test 2: an identity transform with nearest-neighbour sampling ──
# Source and target share one grid, so the output must equal the input.
cat > "${JOB_DIR}/${TOOL}_lta.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
mov:
  class: File
  path: "${FS_SMALL_BRAIN_MOVED}"
targ:
  class: File
  path: "${FS_SMALL_BRAIN}"
o: "same_as_input.mgz"
lta:
  class: File
  path: "${FS_IDENTITY_LTA}"
interp: nearest
EOF

run_tool "${TOOL}_lta" "${JOB_DIR}/${TOOL}_lta.yml" "$CWL"

echo "── Verifying ${TOOL}_lta outputs ──"
dir="${OUT_DIR}/${TOOL}_lta"
verify_mgz "${dir}/same_as_input.mgz"
check_range "mean absolute difference to the input" \
  "$(fs_mean_abs_diff "${dir}/same_as_input.mgz" "$FS_SMALL_BRAIN_MOVED")" 0 0.001
verify_log "${TOOL}_lta"

# ── Test 3: the other direction (target onto the moving volume's grid), cubic ──
cat > "${JOB_DIR}/${TOOL}_inv.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
mov:
  class: File
  path: "${BRAIN_MGZ}"
targ:
  class: File
  path: "${FS_SMALL_BRAIN}"
o: "small_on_big_grid.mgz"
regheader: true
inv: true
interp: cubic
keep_precision: true
EOF

run_tool "${TOOL}_inv" "${JOB_DIR}/${TOOL}_inv.yml" "$CWL"

echo "── Verifying ${TOOL}_inv outputs ──"
dir="${OUT_DIR}/${TOOL}_inv"
verify_mgz "${dir}/small_on_big_grid.mgz"
check_equal "size" "$(fs_volume_dims "${dir}/small_on_big_grid.mgz")" "256 256 256 1"
verify_log "${TOOL}_inv"
