#!/usr/bin/env bash
# Test: FreeSurfer mri_robust_template (Robust Template from Several Volumes)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mri_robust_template"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_small_volumes

make_template "$CWL" "$TOOL"

# The two inputs are one brain, once as it is and once turned by 6 degrees and
# shifted by 3 mm. In template space the two mapped inputs must lie on top of
# each other: their mean difference must drop to less than half of what it is before.
before="$(fs_mean_abs_diff "$FS_SMALL_BRAIN_MOVED" "$FS_SMALL_BRAIN")"
half="$(awk -v b="$before" 'BEGIN { if (b == "") print ""; else printf "%.4f", b / 2 }')"
echo "  Mean absolute difference between the inputs: ${before:-unknown}"

# ── Test 1: median template, with transforms and mapped inputs ──
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
mov:
  - class: File
    path: "${FS_SMALL_BRAIN}"
  - class: File
    path: "${FS_SMALL_BRAIN_MOVED}"
template: "template.mgz"
auto_detect_sensitivity: true
average: 1
lta: ["tp1.lta", "tp2.lta"]
mapmov: ["tp1_mapped.mgz", "tp2_mapped.mgz"]
weights: ["tp1_weights.mgz", "tp2_weights.mgz"]
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_mgz "${dir}/template.mgz"
check_equal "size" "$(fs_volume_dims "${dir}/template.mgz")" "64 64 64 1"
verify_file "${dir}/tp1.lta"
verify_file "${dir}/tp2.lta"
verify_mgz "${dir}/tp1_mapped.mgz"
verify_mgz "${dir}/tp2_mapped.mgz"
# The tool writes weights only when it constructed them
verify_mgz_optional "${dir}/tp1_weights.mgz"
verify_mgz_optional "${dir}/tp2_weights.mgz"
check_less "mean absolute difference between the mapped inputs" \
  "$(fs_mean_abs_diff "${dir}/tp1_mapped.mgz" "${dir}/tp2_mapped.mgz")" "$half"
verify_log "$TOOL"

# ── Test 2: mean template in the space of the first input, masks, limits ──
cat > "${JOB_DIR}/${TOOL}_fixtp.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
mov:
  - class: File
    path: "${FS_SMALL_BRAIN}"
  - class: File
    path: "${FS_SMALL_BRAIN_MOVED}"
template: "template_fixtp.mgz"
sat: 4.685
inittp: 1
fixed_timepoint: true
intensity_scaling: true
average: 0
subsample_threshold: 200
masks:
  - class: File
    path: "${FS_SMALL_BRAIN}"
  - class: File
    path: "${FS_SMALL_BRAIN_MOVED}"
lta: ["fix1.lta", "fix2.lta"]
mapmov: ["fix1_mapped.mgz", "fix2_mapped.mgz"]
maxit: 5
highit: 5
epsit: 0.01
EOF

run_tool "${TOOL}_fixtp" "${JOB_DIR}/${TOOL}_fixtp.yml" "$CWL"

echo "── Verifying ${TOOL}_fixtp outputs ──"
dir="${OUT_DIR}/${TOOL}_fixtp"
verify_mgz "${dir}/template_fixtp.mgz"
verify_file "${dir}/fix1.lta"
verify_file "${dir}/fix2.lta"
check_less "mean absolute difference between the mapped inputs" \
  "$(fs_mean_abs_diff "${dir}/fix1_mapped.mgz" "${dir}/fix2_mapped.mgz")" "$half"
verify_log "${TOOL}_fixtp"

# ── Test 3: known transforms given, no further iteration ───────
cat > "${JOB_DIR}/${TOOL}_ixforms.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
mov:
  - class: File
    path: "${FS_SMALL_BRAIN}"
  - class: File
    path: "${FS_SMALL_BRAIN_MOVED}"
template: "template_ixforms.mgz"
auto_detect_sensitivity: true
no_iteration: true
ixforms:
  - class: File
    path: "${OUT_DIR}/${TOOL}/tp1.lta"
  - class: File
    path: "${OUT_DIR}/${TOOL}/tp2.lta"
mapmov: ["ix1_mapped.mgz", "ix2_mapped.mgz"]
EOF

run_tool "${TOOL}_ixforms" "${JOB_DIR}/${TOOL}_ixforms.yml" "$CWL"

echo "── Verifying ${TOOL}_ixforms outputs ──"
dir="${OUT_DIR}/${TOOL}_ixforms"
verify_mgz "${dir}/template_ixforms.mgz"
check_less "mean absolute difference between the mapped inputs" \
  "$(fs_mean_abs_diff "${dir}/ix1_mapped.mgz" "${dir}/ix2_mapped.mgz")" "$half"
verify_log "${TOOL}_ixforms"
