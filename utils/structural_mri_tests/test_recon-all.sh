#!/usr/bin/env bash
# Test: FreeSurfer recon-all (Complete Cortical Reconstruction Pipeline)
#
# STANDALONE TEST — NOT included in run_all.sh
# Runtime: 6-24 hours depending on hardware.
#
# Usage:
#   bash utils/structural_mri_tests/test_recon-all.sh
#   RECON_ALL_QUICK_ONLY=1 bash utils/structural_mri_tests/test_recon-all.sh   # quick check only
#
# This test runs the full recon-all pipeline (autorecon1 + autorecon2 + autorecon3)
# on MNI152 2mm data. It requires a valid FreeSurfer license.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="recon-all"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_fsl_data
prepare_freesurfer_data

CWLTOOL_ARGS+=(--no-read-only)

# ── Quick check: continue an existing subject (seconds, not hours) ──
# bert is continued with the volume steps of autorecon2 and no input image.
# -dontrun makes recon-all print those steps without running them.
cat > "${JOB_DIR}/${TOOL}_continue.yml" <<EOF
subjects_dir:
  class: Directory
  path: ${FS_SUBJECTS_DIR}
fs_license:
  class: File
  path: ${FS_LICENSE}
subject_id: ${FS_SUBJECT}
autorecon2_volonly: true
extra_flags: ["-dontrun"]
EOF

run_tool "${TOOL}_continue" "${JOB_DIR}/${TOOL}_continue.yml" "$CWL"

echo "── Verifying ${TOOL}_continue outputs ──"
# The subject's folder is copied into the output folder and continued there
verify_file "${OUT_DIR}/${TOOL}_continue/${FS_SUBJECT}/mri/brain.mgz"
grep -q "CA Normalize" "${OUT_DIR}/${TOOL}_continue/recon-all.log" \
  || die "continue: recon-all did not plan the volume steps of autorecon2"
echo "  Planned steps start at: CA Normalize"
verify_log "${TOOL}_continue"

# RECON_ALL_QUICK_ONLY=1 stops here, before the 6-24 hour full run.
if [[ "${RECON_ALL_QUICK_ONLY:-0}" == "1" ]]; then
  echo "RECON_ALL_QUICK_ONLY=1: the full recon-all run is skipped."
  exit 0
fi

# ── Data prep: create empty subjects directory for new subject ──
RECON_SUBJECTS="${DERIVED_DIR}/recon_subjects"
mkdir -p "$RECON_SUBJECTS"

# ── Run recon-all CWL ────────────────────────────────────────
make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
subjects_dir:
  class: Directory
  path: ${RECON_SUBJECTS}
fs_license:
  class: File
  path: ${FS_LICENSE}
subject_id: test_recon
input_t1:
  class: File
  path: ${T1W_2MM}
run_all: true
openmp: 2
EOF

echo "WARNING: recon-all takes 6-24 hours to complete."
echo "Started at: $(date)"

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "Finished at: $(date)"

# ── Verify outputs ─────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"

if [[ -d "${dir}/test_recon" ]]; then
  echo "  Subject directory found: ${dir}/test_recon"
  for subdir in mri surf label stats; do
    if [[ -d "${dir}/test_recon/${subdir}" ]]; then
      echo "  OK: ${subdir}/ exists"
    else
      echo "  WARN: ${subdir}/ not found"
    fi
  done

  # Key volume outputs
  verify_mgz_optional "${dir}/test_recon/mri/T1.mgz"
  verify_mgz_optional "${dir}/test_recon/mri/brain.mgz"
  verify_mgz_optional "${dir}/test_recon/mri/aparc+aseg.mgz" "INT"

  # Key surface outputs
  verify_surface_optional "${dir}/test_recon/surf/lh.white"
  verify_surface_optional "${dir}/test_recon/surf/rh.white"
  verify_surface_optional "${dir}/test_recon/surf/lh.pial"
  verify_surface_optional "${dir}/test_recon/surf/rh.pial"
else
  echo "  WARN: subject output directory not found"
fi

verify_log "$TOOL"
verify_file_optional "${dir}/recon-all.err.log"
