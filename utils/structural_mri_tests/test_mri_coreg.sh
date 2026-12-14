#!/usr/bin/env bash
# Test: FreeSurfer mri_coreg (Linear Coregistration)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mri_coreg"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_small_volumes

make_template "$CWL" "$TOOL"

# The moving volume is the reference turned by 6 degrees and shifted by 3 mm.
# A good registration brings it back, so the mean difference to the reference
# must drop to less than half of what it is before.
before="$(fs_mean_abs_diff "$FS_SMALL_BRAIN_MOVED" "$FS_SMALL_BRAIN")"
half="$(awk -v b="$before" 'BEGIN { if (b == "") print ""; else printf "%.4f", b / 2 }')"
echo "  Mean absolute difference before registration: ${before:-unknown}"

check_registration() {
  local lta="$1"
  local applied="${lta%.lta}_applied.mgz"
  docker_fs mri_vol2vol --mov "$FS_SMALL_BRAIN_MOVED" --targ "$FS_SMALL_BRAIN" --lta "$lta" --o "$applied" \
    > "${LOG_DIR}/${TOOL}_check.log" 2>&1 || true
  check_less "mean absolute difference after registration" "$(fs_mean_abs_diff "$applied" "$FS_SMALL_BRAIN")" "$half"
}

# ── Test 1: two volumes, six degrees of freedom ────────────────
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
ref:
  class: File
  path: "${FS_SMALL_BRAIN}"
reg: "coreg.lta"
regdat: "coreg.dat"
dof: 6
threads: 2
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/coreg.lta"
verify_file "${dir}/coreg.dat"
check_registration "${dir}/coreg.lta"
verify_log "$TOOL"

# ── Test 2: a subject in place of the reference volume ─────────
# No ref: the subject's brainmask.mgz is the reference. reg is left out, so the
# output takes its default name.
cat > "${JOB_DIR}/${TOOL}_subject.yml" <<EOF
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
subject: "${FS_SUBJECT}"
no_ref_mask: true
threads: 2
EOF

run_tool "${TOOL}_subject" "${JOB_DIR}/${TOOL}_subject.yml" "$CWL"

echo "── Verifying ${TOOL}_subject outputs ──"
dir="${OUT_DIR}/${TOOL}_subject"
verify_file "${dir}/registration.lta"
check_registration "${dir}/registration.lta"
verify_log "${TOOL}_subject"

# ── Test 3: search settings, masks and a starting registration ──
cat > "${JOB_DIR}/${TOOL}_options.yml" <<EOF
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
ref:
  class: File
  path: "${FS_SMALL_BRAIN}"
reg: "coreg_options.lta"
dof: 9
sep: 4
ftol: 0.0001
linmintol: 0.01
bf_lim: 10
bf_nsamp: 10
ref_mask:
  class: File
  path: "${FS_SMALL_BRAIN}"
mov_mask:
  class: File
  path: "${FS_SMALL_BRAIN_MOVED}"
init_reg:
  class: File
  path: "${OUT_DIR}/${TOOL}/coreg.lta"
EOF

run_tool "${TOOL}_options" "${JOB_DIR}/${TOOL}_options.yml" "$CWL"

echo "── Verifying ${TOOL}_options outputs ──"
dir="${OUT_DIR}/${TOOL}_options"
verify_file "${dir}/coreg_options.lta"
check_registration "${dir}/coreg_options.lta"
verify_log "${TOOL}_options"

# ── Test 4: without the brute-force search ─────────────────────
cat > "${JOB_DIR}/${TOOL}_no_bf.yml" <<EOF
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
ref:
  class: File
  path: "${FS_SMALL_BRAIN}"
reg: "coreg_no_bf.lta"
no_bf: true
EOF

run_tool "${TOOL}_no_bf" "${JOB_DIR}/${TOOL}_no_bf.yml" "$CWL"

echo "── Verifying ${TOOL}_no_bf outputs ──"
dir="${OUT_DIR}/${TOOL}_no_bf"
verify_file "${dir}/coreg_no_bf.lta"
check_registration "${dir}/coreg_no_bf.lta"
verify_log "${TOOL}_no_bf"
