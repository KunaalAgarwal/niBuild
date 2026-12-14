#!/usr/bin/env bash
# Test: FreeSurfer lta_convert (Transform Format Conversion)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="lta_convert"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_small_volumes

make_template "$CWL" "$TOOL"

TAL_LTA="${FS_SUBJECT_DIR}/mri/transforms/talairach.lta"
[[ -f "$TAL_LTA" ]] || die "Missing ${TAL_LTA}"

# ── Test 1: one LTA written in every output format ─────────────
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
in_lta:
  class: File
  path: "${TAL_LTA}"
out_lta: "tal_copy.lta"
out_fsl: "tal_fsl.mat"
out_mni: "tal_mni.xfm"
out_reg: "tal_reg.dat"
out_itk: "tal_itk.txt"
subject: "${FS_SUBJECT}"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/tal_copy.lta"
verify_file "${dir}/tal_fsl.mat"
verify_file "${dir}/tal_mni.xfm"
verify_file "${dir}/tal_reg.dat"
verify_file "${dir}/tal_itk.txt"
# The FSL matrix has four rows of four numbers
check_equal "rows of four numbers in the FSL matrix" \
  "$(awk 'NF == 4 { n++ } END { print n + 0 }' "${dir}/tal_fsl.mat")" "4"
verify_log "$TOOL"

# ── Test 2: the identity transform between two image geometries ──
cat > "${JOB_DIR}/${TOOL}_identity.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
identity: true
src:
  class: File
  path: "${FS_SMALL_BRAIN_MOVED}"
trg:
  class: File
  path: "${FS_SMALL_BRAIN}"
out_lta: "identity.lta"
EOF

run_tool "${TOOL}_identity" "${JOB_DIR}/${TOOL}_identity.yml" "$CWL"

echo "── Verifying ${TOOL}_identity outputs ──"
dir="${OUT_DIR}/${TOOL}_identity"
verify_file "${dir}/identity.lta"
# The four matrix rows follow the line "1 4 4"
if awk '
    found && rows < 4 { rows++; for (i = 1; i <= 4; i++) { want = (i == rows) ? 1 : 0; d = $i - want; if (d < 0) d = -d; if (d > 0.000001) bad = 1 } }
    $1 == "1" && $2 == "4" && $3 == "4" { found = 1 }
    END { exit (bad || rows != 4) ? 1 : 0 }
  ' "${dir}/identity.lta"; then
  echo "  OK: the matrix is the identity"
else
  echo "  FAIL: the matrix is not the identity:"
  cat "${dir}/identity.lta"
  exit 1
fi
verify_log "${TOOL}_identity"

# ── Test 3: inverted, written as a voxel-to-voxel transform ────
cat > "${JOB_DIR}/${TOOL}_invert.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
in_lta:
  class: File
  path: "${TAL_LTA}"
out_lta: "tal_inverse_vox.lta"
invert: true
ltavox2vox: true
EOF

run_tool "${TOOL}_invert" "${JOB_DIR}/${TOOL}_invert.yml" "$CWL"

echo "── Verifying ${TOOL}_invert outputs ──"
dir="${OUT_DIR}/${TOOL}_invert"
verify_file "${dir}/tal_inverse_vox.lta"
# Type 0 is a voxel-to-voxel transform (1 is RAS-to-RAS)
check_equal "transform type" \
  "$(awk '$1 == "type" { print $3; exit }' "${dir}/tal_inverse_vox.lta")" "0"
verify_log "${TOOL}_invert"
