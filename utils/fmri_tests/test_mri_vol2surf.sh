#!/usr/bin/env bash
# Test: FreeSurfer mri_vol2surf (Volume to Surface Projection)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mri_vol2surf"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_data

make_template "$CWL" "$TOOL"

BRAIN_MGZ="${FS_SUBJECT_DIR}/mri/brain.mgz"

# Project brain.mgz onto bert's left hemisphere surface
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
source_file:
  class: File
  path: "${BRAIN_MGZ}"
hemi: lh
output: "vol2surf.mgh"
reg_header: "${FS_SUBJECT}"
subject: "${FS_SUBJECT}"
projfrac: 0.5
interp: nearest
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"

verify_file "${dir}/vol2surf.mgh"
verify_log "$TOOL"

# ── Test 2: average along the surface normal (start, stop, step) ──
cat > "${JOB_DIR}/${TOOL}_avg.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
source_file:
  class: File
  path: "${BRAIN_MGZ}"
hemi: lh
output: "vol2surf_avg.mgh"
reg_header: "${FS_SUBJECT}"
subject: "${FS_SUBJECT}"
projfrac_avg: [0, 1, 0.2]
interp: trilinear
EOF

run_tool "${TOOL}_avg" "${JOB_DIR}/${TOOL}_avg.yml" "$CWL"

echo "── Verifying ${TOOL}_avg outputs ──"
dir="${OUT_DIR}/${TOOL}_avg"

verify_file "${dir}/vol2surf_avg.mgh"
# mri_vol2surf reports the range it samples; all three numbers must have reached it
grep -q "Projecting 0 1 0.2" "${dir}/mri_vol2surf.log" \
  || die "avg: mri_vol2surf did not sample the range 0 1 0.2"
echo "  Sampled range: 0 1 0.2"
verify_log "${TOOL}_avg"
