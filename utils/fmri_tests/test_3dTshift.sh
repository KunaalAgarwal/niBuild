#!/usr/bin/env bash
# Test: AFNI 3dTshift (Slice Timing Correction)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="3dTshift"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_fmri_data

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
input:
  class: File
  path: "${BOLD_CLIP_RES}"
prefix: "tshift"
tpattern: "alt+z"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_afni "${TOOL_OUT}/tshift+orig.HEAD"
# The data file comes with the header
if [[ -s "${TOOL_OUT}/tshift+orig.BRIK" || -s "${TOOL_OUT}/tshift+orig.BRIK.gz" ]]; then
  echo "  FOUND: data file of tshift+orig"
else
  echo "  FAIL: MISSING: tshift+orig.BRIK"
  exit 1
fi
verify_log "$TOOL"

# ── Test 2: NIfTI output (the prefix names a .nii.gz file) ────────
cat > "${JOB_DIR}/${TOOL}_nifti.yml" <<EOF
input:
  class: File
  path: "${BOLD_CLIP_RES}"
prefix: "tshift_nii.nii.gz"
tpattern: "alt+z"
EOF

run_tool "${TOOL}_nifti" "${JOB_DIR}/${TOOL}_nifti.yml" "$CWL"

echo "── Verifying ${TOOL}_nifti outputs ──"
verify_nifti "${OUT_DIR}/${TOOL}_nifti/tshift_nii.nii.gz"
verify_log "${TOOL}_nifti"

# ── Test 3: slice times from a file ───────────────────────────
# One offset per slice. The file holds the seq+z times, so the result must match a
# seq+z run and must differ from the alt+z run above.
NZ="$(docker_afni 3dinfo -nk "${BOLD_CLIP_RES}" 2>&1 | tail -n 1)"
TR_SEC="$(docker_afni 3dinfo -tr "${BOLD_CLIP_RES}" 2>&1 | tail -n 1)"
SLICE_TIMES="${DERIVED_DIR}/slice_times_seq.1D"
awk -v nz="$NZ" -v tr="$TR_SEC" 'BEGIN { for (i = 0; i < nz; i++) printf "%.6f ", i * tr / nz; print "" }' > "$SLICE_TIMES"

cat > "${JOB_DIR}/${TOOL}_file.yml" <<EOF
input:
  class: File
  path: "${BOLD_CLIP_RES}"
prefix: "tshift_file.nii.gz"
tpattern_file:
  class: File
  path: "${SLICE_TIMES}"
EOF
cat > "${JOB_DIR}/${TOOL}_seq.yml" <<EOF
input:
  class: File
  path: "${BOLD_CLIP_RES}"
prefix: "tshift_seq.nii.gz"
tpattern: "seq+z"
EOF

run_tool "${TOOL}_file" "${JOB_DIR}/${TOOL}_file.yml" "$CWL"
run_tool "${TOOL}_seq" "${JOB_DIR}/${TOOL}_seq.yml" "$CWL"

echo "── Verifying ${TOOL}_file outputs ──"
FILE_OUT="${OUT_DIR}/${TOOL}_file/tshift_file.nii.gz"
verify_nifti "$FILE_OUT"
verify_log "${TOOL}_file"

# Largest absolute difference between two volumes, as a whole number
max_abs_diff() {
  local diff="${DERIVED_DIR}/tshift_diff.nii.gz"
  docker_fsl fslmaths "$1" -sub "$2" -abs "$diff" -odt float >> "${LOG_DIR}/${TOOL}_diff.log" 2>&1
  docker_fsl fslstats "$diff" -R 2>> "${LOG_DIR}/${TOOL}_diff.log" | awk '{printf "%d", $2 + 0.5}'
}
: > "${LOG_DIR}/${TOOL}_diff.log"
same="$(max_abs_diff "$FILE_OUT" "${OUT_DIR}/${TOOL}_seq/tshift_seq.nii.gz")"
other="$(max_abs_diff "$FILE_OUT" "${OUT_DIR}/${TOOL}_nifti/tshift_nii.nii.gz")"
echo "  Largest difference: ${same} against seq+z, ${other} against alt+z"
if [[ -z "$same" || -z "$other" || "$same" -gt 1 || "$other" -le 1 ]]; then
  echo "  FAIL: the slice timing file was not applied as seq+z times"
  exit 1
fi
echo "  PASS: the slice timing file gives the seq+z result"
