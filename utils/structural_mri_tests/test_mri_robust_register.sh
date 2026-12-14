#!/usr/bin/env bash
# Test: FreeSurfer mri_robust_register (Robust Registration)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mri_robust_register"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_small_volumes

make_template "$CWL" "$TOOL"

# The moving volume is the destination turned by 6 degrees and shifted by 3 mm.
# A good registration brings it back, so the mean difference between the mapped
# moving volume and the destination must drop to less than half of what it is before.
before="$(fs_mean_abs_diff "$FS_SMALL_BRAIN_MOVED" "$FS_SMALL_BRAIN")"
half="$(awk -v b="$before" 'BEGIN { if (b == "") print ""; else printf "%.4f", b / 2 }')"
echo "  Mean absolute difference before registration: ${before:-unknown}"

# ── Test 1: robust cost with automatic sensitivity, every output ──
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
  path: "${FS_SMALL_BRAIN_MOVED}"
dst:
  class: File
  path: "${FS_SMALL_BRAIN}"
lta: "robust.lta"
satit: true
mapmov: "robust_mapped.mgz"
mapmovhdr: "robust_header_only.mgz"
weights: "robust_weights.mgz"
iscale: true
iscaleout: "robust_iscale.txt"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/robust.lta"
verify_mgz "${dir}/robust_mapped.mgz"
verify_mgz "${dir}/robust_header_only.mgz"
verify_mgz "${dir}/robust_weights.mgz"
verify_file "${dir}/robust_iscale.txt"
check_less "mean absolute difference after registration" \
  "$(fs_mean_abs_diff "${dir}/robust_mapped.mgz" "$FS_SMALL_BRAIN")" "$half"
verify_log "$TOOL"

# ── Test 2: sensitivity set by hand, iteration limits, no initial alignment ──
cat > "${JOB_DIR}/${TOOL}_sat.yml" <<EOF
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
dst:
  class: File
  path: "${FS_SMALL_BRAIN}"
lta: "robust_sat.lta"
sat: 4.685
mapmov: "robust_sat_mapped.mgz"
nosym: true
no_init: true
maxit: 5
highit: 5
epsit: 0.01
subsample: 200
verbose: 1
EOF

run_tool "${TOOL}_sat" "${JOB_DIR}/${TOOL}_sat.yml" "$CWL"

echo "── Verifying ${TOOL}_sat outputs ──"
dir="${OUT_DIR}/${TOOL}_sat"
verify_file "${dir}/robust_sat.lta"
verify_mgz "${dir}/robust_sat_mapped.mgz"
check_less "mean absolute difference after registration" \
  "$(fs_mean_abs_diff "${dir}/robust_sat_mapped.mgz" "$FS_SMALL_BRAIN")" "$half"
verify_log "${TOOL}_sat"

# ── Test 3: another cost function (needs no sensitivity), affine ──
cat > "${JOB_DIR}/${TOOL}_nmi.yml" <<EOF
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
dst:
  class: File
  path: "${FS_SMALL_BRAIN}"
lta: "robust_nmi.lta"
cost: NMI
affine: true
mapmov: "robust_nmi_mapped.mgz"
EOF

run_tool "${TOOL}_nmi" "${JOB_DIR}/${TOOL}_nmi.yml" "$CWL"

echo "── Verifying ${TOOL}_nmi outputs ──"
dir="${OUT_DIR}/${TOOL}_nmi"
verify_file "${dir}/robust_nmi.lta"
verify_mgz "${dir}/robust_nmi_mapped.mgz"
check_less "mean absolute difference after registration" \
  "$(fs_mean_abs_diff "${dir}/robust_nmi_mapped.mgz" "$FS_SMALL_BRAIN")" "$half"
verify_log "${TOOL}_nmi"

# ── Test 4: a starting transform and masks ─────────────────────
cat > "${JOB_DIR}/${TOOL}_init.yml" <<EOF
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
dst:
  class: File
  path: "${FS_SMALL_BRAIN}"
lta: "robust_init.lta"
satit: true
mapmov: "robust_init_mapped.mgz"
ixform:
  class: File
  path: "${OUT_DIR}/${TOOL}/robust.lta"
mask_mov:
  class: File
  path: "${FS_SMALL_BRAIN_MOVED}"
mask_dst:
  class: File
  path: "${FS_SMALL_BRAIN}"
EOF

run_tool "${TOOL}_init" "${JOB_DIR}/${TOOL}_init.yml" "$CWL"

echo "── Verifying ${TOOL}_init outputs ──"
dir="${OUT_DIR}/${TOOL}_init"
verify_file "${dir}/robust_init.lta"
verify_mgz "${dir}/robust_init_mapped.mgz"
check_less "mean absolute difference after registration" \
  "$(fs_mean_abs_diff "${dir}/robust_init_mapped.mgz" "$FS_SMALL_BRAIN")" "$half"
verify_log "${TOOL}_init"
