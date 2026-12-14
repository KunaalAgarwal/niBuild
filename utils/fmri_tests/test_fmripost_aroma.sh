#!/usr/bin/env bash
# Test: fMRIPost-AROMA (ICA-AROMA on fMRIPrep output)
#
# A real fMRIPrep run takes hours, so the input is a synthetic stand-in written by
# make_fmriprep_derivatives.py: one 40-volume BOLD run on the MNI152NLin6Asym 2 mm
# grid, its brain mask and a confounds table. That is what fMRIPost-AROMA reads.
#
#   1. start-up on the fMRIPrep folder          (--boilerplate-only, about 1 minute)
#   2. start-up on a raw dataset plus that folder (--boilerplate-only, about 1 minute)
#   3. a complete run: MELODIC, classification of the components and both kinds
#      of denoising (about 5 minutes; skipped with FMRIPOST_AROMA_QUICK_ONLY=1)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="fmripost_aroma"
LIB="fmripost_aroma"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

AROMA_IMAGE="${FMRIPOST_AROMA_IMAGE:-nipreps/fmripost-aroma:26.0.0}"
VOLUMES=40
COMPONENTS=5

# ── Synthetic input ───────────────────────────────────────────────
SYN_DIR="${DERIVED_DIR}/fmripost_aroma"
DERIV_DIR="${SYN_DIR}/fmriprep"
RAW_DIR="${SYN_DIR}/raw"
RUN="sub-01_task-rest"
SPACE="space-MNI152NLin6Asym_res-2"
INPUT_BOLD="${DERIV_DIR}/sub-01/func/${RUN}_${SPACE}_desc-preproc_bold.nii.gz"

if [[ ! -f "${DERIV_DIR}/dataset_description.json" || ! -f "${RAW_DIR}/dataset_description.json" ]]; then
  echo "Writing the synthetic fMRIPrep output to ${SYN_DIR}"
  mkdir -p "$SYN_DIR"
  container_exec "$AROMA_IMAGE" python "${SCRIPT_DIR}/make_fmriprep_derivatives.py" \
    "$DERIV_DIR" "$RAW_DIR" "$VOLUMES"
fi
[[ -f "$INPUT_BOLD" ]] || die "Missing ${INPUT_BOLD}"

FILTER_FILE="${SYN_DIR}/bids_filter.json"
echo '{"task": "rest"}' > "$FILTER_FILE"

make_template "$CWL" "$TOOL"

# check_startup NAME MODE: the methods text is there, and the log reports the
# input mode and a built workflow.
check_startup() {
  local name="$1" mode="$2"
  local out="${OUT_DIR}/${name}"
  echo "── Verifying ${name} outputs ──"
  verify_directory "${out}/fmripost_aroma/logs"
  verify_file "${out}/fmripost_aroma/logs/CITATION.md"
  verify_file "${out}/fmripost_aroma.log"
  if grep -q "${mode} workflow mode enabled" "${out}/fmripost_aroma.log"; then
    echo "  FOUND: ${mode} workflow mode"
  else
    echo "  FAIL: fmripost_aroma.log does not report the ${mode} workflow mode"
    exit 1
  fi
  if grep -q "nodes built successfully" "${out}/fmripost_aroma.log"; then
    echo "  FOUND: $(grep -o "fMRIPost-AROMA workflow graph with [0-9]* nodes built successfully" "${out}/fmripost_aroma.log")"
  else
    echo "  FAIL: fmripost_aroma.log does not report a built workflow"
    exit 1
  fi
  verify_log "$name"
}

# ── Test 1: start-up on the fMRIPrep folder ───────────────────────
# error_on_warnings puts "--error-on-warnings" into the logged command line, and
# verify_log reports that word as a potential error: the WARN of this case.
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
bids_dir:
  class: Directory
  path: "${DERIV_DIR}"
participant_label: ["01"]
task_id: rest
output_spaces: ["MNI152NLin6Asym:res-2"]
dummy_scans: 0
error_on_warnings: true
random_seed: 3
boilerplate_only: true
notrack: true
nprocs: 2
omp_nthreads: 1
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"
check_startup "$TOOL" "Derivatives-only"

# ── Test 2: start-up on a raw dataset plus the fMRIPrep folder ────
cat > "${JOB_DIR}/${TOOL}_raw.yml" <<EOF
bids_dir:
  class: Directory
  path: "${RAW_DIR}"
fmriprep_dir:
  class: Directory
  path: "${DERIV_DIR}"
participant_label: ["01"]
bids_filter_file:
  class: File
  path: "${FILTER_FILE}"
skip_bids_validation: true
ignore: [slicetiming]
force: [fmap-jacobian]
boilerplate_only: true
notrack: true
nprocs: 2
EOF

run_tool "${TOOL}_raw" "${JOB_DIR}/${TOOL}_raw.yml" "$CWL"
check_startup "${TOOL}_raw" "Raw+derivatives"

if [[ "${FMRIPOST_AROMA_QUICK_ONLY:-0}" == "1" ]]; then
  echo "FMRIPOST_AROMA_QUICK_ONLY=1: skipping the complete run"
  exit 0
fi

# ── Test 3: a complete run ────────────────────────────────────────
cat > "${JOB_DIR}/${TOOL}_run.yml" <<EOF
bids_dir:
  class: Directory
  path: "${DERIV_DIR}"
participant_label: ["01"]
melodic_dimensionality: ${COMPONENTS}
melodic_seed: 1
denoising_method: [nonaggr, aggr]
notrack: true
nprocs: 2
omp_nthreads: 1
mem_mb: 3000
low_mem: true
EOF

run_tool "${TOOL}_run" "${JOB_DIR}/${TOOL}_run.yml" "$CWL"

echo "── Verifying ${TOOL}_run outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}_run"
FUNC="${TOOL_OUT}/fmripost_aroma/sub-01/func"
METRICS="${FUNC}/${RUN}_model-AROMA_metrics.tsv"
CONFOUNDS="${FUNC}/${RUN}_model-AROMA_desc-confounds_timeseries.tsv"
MIXING="${FUNC}/${RUN}_model-AROMA_${SPACE}_param-mixing_timeseries.tsv"

verify_file "${TOOL_OUT}/fmripost_aroma.log"
if grep -q "fMRIPost-AROMA finished successfully" "${TOOL_OUT}/fmripost_aroma.log"; then
  echo "  FOUND: fMRIPost-AROMA finished successfully"
else
  echo "  FAIL: fmripost_aroma.log does not report a finished run"
  exit 1
fi
verify_file "${TOOL_OUT}/fmripost_aroma/sub-01.html"

# The classification: one row per component, each accepted or rejected
verify_file "$METRICS"
check_equal "components in the metrics table" "$(( $(wc -l < "$METRICS") - 1 ))" "$COMPONENTS"
# count_class VALUE: the rows whose classification column holds VALUE
count_class() {
  awk -F'\t' -v want="$1" '
    NR == 1 { for (i = 1; i <= NF; i++) if ($i == "classification") col = i; next }
    col && $col == want { n++ }
    END { print n + 0 }
  ' "$METRICS"
}
accepted="$(count_class accepted)"
rejected="$(count_class rejected)"
echo "  Classification: ${accepted} accepted, ${rejected} rejected"
check_equal "components classified" "$(( accepted + rejected ))" "$COMPONENTS"

# The mixing matrix: one row per volume, one column per component
verify_file "$MIXING"
check_equal "rows of the mixing matrix" "$(( $(wc -l < "$MIXING") - 1 ))" "$VOLUMES"
check_equal "columns of the mixing matrix" "$(head -n 1 "$MIXING" | awk -F'\t' '{ print NF }')" "$COMPONENTS"

# The confounds: one row per volume, one aroma_motion column per rejected component
verify_file "$CONFOUNDS"
check_equal "rows of the confounds table" "$(( $(wc -l < "$CONFOUNDS") - 1 ))" "$VOLUMES"
check_equal "aroma_motion columns of the confounds table" \
  "$(head -n 1 "$CONFOUNDS" | tr '\t' '\n' | grep -c '^aroma_motion_' || true)" "$rejected"

# temporal_std FILE: the standard deviation over time, averaged over the brain
temporal_std() {
  local tstd="${SYN_DIR}/tstd.nii.gz"
  docker_fsl fslmaths "$1" -Tstd "$tstd" >&2
  docker_fsl fslstats "$tstd" -M | awk '{ print $1 }'
  rm -f "$tstd"
}

# Denoising removes variance and keeps the grid
input_std="$(temporal_std "$INPUT_BOLD")"
echo "  Temporal standard deviation of the input series: ${input_std}"
for method in nonaggr aggr; do
  denoised="${FUNC}/${RUN}_${SPACE}_desc-${method}Denoised_bold.nii.gz"
  verify_nifti "$denoised"
  check_equal "volumes of the ${method} series" \
    "$(docker_fsl fslval "$denoised" dim4 | tr -d '[:space:]')" "$VOLUMES"
  check_less "temporal standard deviation after ${method} denoising" \
    "$(temporal_std "$denoised")" "$input_std"
done
verify_log "${TOOL}_run"
