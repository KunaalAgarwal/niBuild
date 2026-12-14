#!/usr/bin/env bash
# Shared infrastructure for structural MRI CWL test scripts.
# Source this file at the top of every test_*.sh script.

set -uo pipefail
shopt -s nullglob

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[1]:-${BASH_SOURCE[0]}}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

CWL_DIR="${ROOT_DIR}/public/cwl"
JOB_DIR="${SCRIPT_DIR}/jobs"
OUT_DIR="${SCRIPT_DIR}/out"
LOG_DIR="${SCRIPT_DIR}/logs"
DATA_DIR="${SCRIPT_DIR}/data"
DERIVED_DIR="${SCRIPT_DIR}/derived"
SUMMARY_FILE="${SCRIPT_DIR}/summary.tsv"

# Docker images
FSL_IMAGE="${FSL_DOCKER_IMAGE:-brainlife/fsl:latest}"
ANTS_IMAGE="${ANTS_DOCKER_IMAGE:-fnndsc/ants:latest}"
FS_IMAGE="${FREESURFER_DOCKER_IMAGE:-freesurfer/freesurfer:7.4.1}"
AFNI_IMAGE="${AFNI_DOCKER_IMAGE:-brainlife/afni:latest}"

DOCKER_PLATFORM="${DOCKER_PLATFORM:-}"

# ANTs tuning
RES_MM="${ANTS_TEST_RES_MM:-6}"
ANTS_NUM_THREADS="${ANTS_NUM_THREADS:-1}"
ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS="${ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS:-1}"
export ANTS_NUM_THREADS ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS

# FreeSurfer license
LICENSE_FILE="${FS_LICENSE:-}"

CWLTOOL_BIN="${CWLTOOL_BIN:-cwltool}"
CWLTOOL_ARGS=()
RERUN_PASSED=0

for arg in "$@"; do
  case "$arg" in
    --rerun-passed|--rerun-all) RERUN_PASSED=1 ;;
  esac
done

# ── Utility functions ──────────────────────────────────────────────

die() { echo "ERROR: $1" >&2; exit 1; }

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    die "Missing required command: $1"
  fi
}

first_match() {
  local pattern
  for pattern in "$@"; do
    for f in $pattern; do
      echo "$f"
      return 0
    done
  done
  return 1
}

find_one() {
  local root="$1" pattern="$2"
  if [[ "$pattern" == */* ]]; then
    find "$root" -type f -path "*$pattern" | head -n1
  else
    find "$root" -type f -name "$pattern" | head -n1
  fi
}

setup_dirs() {
  mkdir -p "$JOB_DIR" "$OUT_DIR" "$LOG_DIR" "$DATA_DIR" "$DERIVED_DIR"
}

# ── Docker helpers ─────────────────────────────────────────────────

# The engine (CONTAINER_ENGINE=docker or singularity) lives in utils/_container.sh.
# The docker_* names below are kept for the test scripts; they follow the engine.
source "${ROOT_DIR}/utils/_container.sh"

_docker_run() { container_run "$@"; }

docker_fsl()  { _docker_run "$FSL_IMAGE"  "$@"; }
docker_ants() {
  _docker_run "$ANTS_IMAGE" \
    env ANTS_NUM_THREADS="$ANTS_NUM_THREADS" \
    ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS="$ITK_GLOBAL_DEFAULT_NUMBER_OF_THREADS" \
    "$@"
}
docker_fs() {
  if [[ -n "${LICENSE_FILE:-}" && -f "$LICENSE_FILE" ]]; then
    _docker_run "$FS_IMAGE" env FS_LICENSE="$LICENSE_FILE" "$@"
  else
    _docker_run "$FS_IMAGE" "$@"
  fi
}
docker_afni() { _docker_run "$AFNI_IMAGE" "$@"; }

copy_from_fsl_image() {
  local src_rel="$1" dest="$2"
  docker_fsl /bin/sh -c "
    for d in \"\${FSLDIR:-}\" /usr/local/fsl /usr/share/fsl /opt/fsl /usr/share/data/fsl-mni152-templates; do
      if [ -n \"\$d\" ] && [ -f \"\$d/${src_rel}\" ]; then
        cp \"\$d/${src_rel}\" \"${dest}\"
        exit 0
      fi
    done
    # Also try the filename directly under template dirs
    local base=\$(basename \"${src_rel}\")
    for d in /usr/share/data/fsl-mni152-templates; do
      if [ -f \"\$d/\$base\" ]; then
        cp \"\$d/\$base\" \"${dest}\"
        exit 0
      fi
    done
    exit 1
  "
}

copy_from_fs_image() {
  local src_rel="$1" dest="$2"
  docker_fs /bin/sh -c "
    for d in \"\${FREESURFER_HOME:-}\" /opt/freesurfer /usr/local/freesurfer /usr/share/freesurfer; do
      if [ -n \"\$d\" ] && [ -f \"\$d/${src_rel}\" ]; then
        cp \"\$d/${src_rel}\" \"${dest}\"
        exit 0
      fi
    done
    exit 1
  "
}

copy_from_afni_image() {
  local src_rel="$1" dest="$2"
  docker_afni /bin/sh -c "
    for d in \"\${AFNI_HOME:-}\" /opt/afni /usr/local/afni /usr/share/afni /usr/share/afni/atlases /usr/lib/afni; do
      if [ -n \"\$d\" ] && [ -f \"\$d/${src_rel}\" ]; then
        cp \"\$d/${src_rel}\" \"${dest}\"
        exit 0
      fi
    done
    exit 1
  "
}

# ── CWL template generation ───────────────────────────────────────

make_template() {
  local cwl_file="$1" tool_name="$2"
  local tmpl="${JOB_DIR}/${tool_name}_template.yml"
  (cd /tmp && "$CWLTOOL_BIN" --make-template "$cwl_file") > "$tmpl" 2>/dev/null || true
  verify_make_template "$tool_name" || true
}

# ── Verification helpers ──────────────────────────────────────

verify_make_template() {
  local tool_name="$1"
  local tmpl="${JOB_DIR}/${tool_name}_template.yml"
  if [[ ! -f "$tmpl" ]]; then
    echo "  WARN: make-template did not produce ${tmpl}"
    return 1
  fi
  if [[ ! -s "$tmpl" ]]; then
    echo "  WARN: make-template output is empty: ${tmpl}"
    return 1
  fi
  if ! grep -q ':' "$tmpl" 2>/dev/null; then
    echo "  WARN: make-template output does not look like YAML: ${tmpl}"
    return 1
  fi
  echo "  make-template: OK ($(wc -l < "$tmpl") lines)"
  return 0
}

verify_nifti() {
  local nii="$1"
  local expected_dtype="${2:-}"
  local bn
  bn="$(basename "$nii")"

  if [[ ! -f "$nii" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$nii" 2>/dev/null || stat -f%z "$nii" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"

  local dims
  dims="$(docker_fsl fslhd "$nii" 2>&1 | grep -E '^dim[1-4]\s' || true)"
  echo "  Dims   (${bn}): ${dims}"

  local pixdims
  pixdims="$(docker_fsl fslhd "$nii" 2>&1 | grep -E '^pixdim[1-3]\s' || true)"
  echo "  Pixdim (${bn}): ${pixdims}"

  local dtype
  dtype="$(docker_fsl fslhd "$nii" 2>&1 | grep -E '^data_type\s' || true)"
  echo "  Dtype  (${bn}): ${dtype}"
  if [[ -n "$expected_dtype" && -n "$dtype" ]]; then
    if ! echo "$dtype" | grep -qi "$expected_dtype"; then
      echo "  WARN: expected datatype ${expected_dtype}, got: ${dtype}"
    fi
  fi

  local range
  range="$(docker_fsl fslstats "$nii" -R 2>/dev/null || true)"
  echo "  Range  (${bn}): ${range}"
  if [[ "$range" == "0.000000 0.000000" ]]; then
    echo "  WARN: image appears to be all zeros: ${bn}"
  fi

  return 0
}

verify_nifti_optional() {
  local nii="$1"
  local expected_dtype="${2:-}"
  local bn
  bn="$(basename "$nii")"
  if [[ ! -f "$nii" ]]; then
    echo "  OPTIONAL-SKIP: ${bn} (not produced)"
    return 0
  fi
  verify_nifti "$nii" "$expected_dtype"
}

verify_mat() {
  local mat="$1"
  local expected_rows="${2:-4}"
  local bn
  bn="$(basename "$mat")"

  if [[ ! -f "$mat" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  if [[ ! -s "$mat" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  local rows
  rows="$(wc -l < "$mat" 2>/dev/null || echo 0)"
  echo "  FOUND: ${bn} (${rows} rows)"
  if [[ "$rows" -lt "$expected_rows" ]]; then
    echo "  WARN: expected at least ${expected_rows} rows, got ${rows}: ${bn}"
  fi
  return 0
}

verify_mat_optional() {
  local mat="$1"
  local expected_rows="${2:-4}"
  local bn
  bn="$(basename "$mat")"
  if [[ ! -f "$mat" ]]; then
    echo "  OPTIONAL-SKIP: ${bn} (not produced)"
    return 0
  fi
  verify_mat "$mat" "$expected_rows"
}

verify_csv() {
  local csv="$1"
  local min_rows="${2:-1}"
  local bn
  bn="$(basename "$csv")"

  if [[ ! -f "$csv" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  if [[ ! -s "$csv" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  local rows
  rows="$(wc -l < "$csv" 2>/dev/null || echo 0)"
  echo "  FOUND: ${bn} (${rows} rows)"
  if [[ "$rows" -lt "$min_rows" ]]; then
    echo "  WARN: expected at least ${min_rows} rows, got ${rows}: ${bn}"
  fi
  return 0
}

verify_log() {
  local tool_name="$1"
  local log_file="${LOG_DIR}/${tool_name}.log"
  if [[ ! -f "$log_file" ]]; then
    echo "  WARN: log file not found: ${log_file}"
    return 0
  fi
  if grep -qiE 'error|exception|segfault|core dump|fatal' "$log_file" 2>/dev/null; then
    echo "  WARN: potential errors in log:"
    grep -iE 'error|exception|segfault|core dump|fatal' "$log_file" | head -5
  else
    echo "  Log: no errors detected"
  fi
}

verify_mgz() {
  local mgz="$1"
  local expected_dtype="${2:-}"
  local bn
  bn="$(basename "$mgz")"

  if [[ ! -f "$mgz" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$mgz" 2>/dev/null || stat -f%z "$mgz" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"

  local info
  info="$(docker_fs mri_info "$mgz" 2>&1 || true)"

  local dims
  dims="$(echo "$info" | grep -E '^\s*dimensions' || true)"
  echo "  Dims   (${bn}): ${dims}"

  local voxel
  voxel="$(echo "$info" | grep -E '^\s*voxel sizes' || true)"
  echo "  Voxel  (${bn}): ${voxel}"

  local dtype
  dtype="$(echo "$info" | grep -E '^\s*type' || true)"
  echo "  Dtype  (${bn}): ${dtype}"
  if [[ -n "$expected_dtype" && -n "$dtype" ]]; then
    if ! echo "$dtype" | grep -qi "$expected_dtype"; then
      echo "  WARN: expected datatype ${expected_dtype}, got: ${dtype}"
    fi
  fi

  return 0
}

verify_mgz_optional() {
  local mgz="$1"
  local expected_dtype="${2:-}"
  local bn
  bn="$(basename "$mgz")"
  if [[ ! -f "$mgz" ]]; then
    echo "  OPTIONAL-SKIP: ${bn} (not produced)"
    return 0
  fi
  verify_mgz "$mgz" "$expected_dtype"
}

verify_surface() {
  local surf="$1"
  local bn
  bn="$(basename "$surf")"

  if [[ ! -f "$surf" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$surf" 2>/dev/null || stat -f%z "$surf" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"

  local info
  info="$(docker_fs mris_info "$surf" 2>&1 || true)"

  local vertices
  vertices="$(echo "$info" | grep -iE 'num_vert|vertices' | head -1 || true)"
  echo "  Vertices (${bn}): ${vertices}"

  local faces
  faces="$(echo "$info" | grep -iE 'num_face|faces' | head -1 || true)"
  echo "  Faces    (${bn}): ${faces}"

  return 0
}

verify_surface_optional() {
  local surf="$1"
  local bn
  bn="$(basename "$surf")"
  if [[ ! -f "$surf" ]]; then
    echo "  OPTIONAL-SKIP: ${bn} (not produced)"
    return 0
  fi
  verify_surface "$surf"
}

verify_file() {
  local f="$1"
  local bn
  bn="$(basename "$f")"

  if [[ ! -f "$f" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$f" 2>/dev/null || stat -f%z "$f" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"
  return 0
}

verify_file_optional() {
  local f="$1"
  local bn
  bn="$(basename "$f")"
  if [[ ! -f "$f" ]]; then
    echo "  OPTIONAL-SKIP: ${bn} (not produced)"
    return 0
  fi
  verify_file "$f"
}

verify_afni() {
  local dset="$1"
  local bn
  bn="$(basename "$dset")"

  if [[ ! -f "$dset" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$dset" 2>/dev/null || stat -f%z "$dset" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"

  local info
  # Last line only: the image's start script and AFNI notices print before the result.
  info="$(docker_afni 3dinfo -n4 -ad3 -space "$dset" 2>&1 | grep -v '^\*\*' | tail -n 1 || true)"
  echo "  3dinfo (${bn}): ${info}"

  local ni
  ni="$(echo "$info" | awk '{print $1}')"
  if [[ -z "$ni" || "$ni" == "0" ]]; then
    echo "  WARN: could not verify dimensions: ${bn}"
  fi

  return 0
}

verify_afni_optional() {
  local dset="$1"
  local bn
  bn="$(basename "$dset")"
  if [[ ! -f "$dset" ]]; then
    echo "  OPTIONAL-SKIP: ${bn} (not produced)"
    return 0
  fi
  verify_afni "$dset"
}

# The data file of an AFNI header: <name>.BRIK (or .BRIK.gz) next to <name>.HEAD.
verify_afni_data() {
  local base="${1%.HEAD}"
  if [[ -s "${base}.BRIK" || -s "${base}.BRIK.gz" ]]; then
    echo "  FOUND: data file of $(basename "$base")"
    return 0
  fi
  echo "  FAIL: MISSING: $(basename "$base").BRIK"
  return 1
}

# check_range LABEL VALUE MIN MAX: fails unless MIN <= VALUE <= MAX.
check_range() {
  local label="$1" value="$2" lo="$3" hi="$4"
  if awk -v v="$value" -v lo="$lo" -v hi="$hi" 'BEGIN { exit !(v != "" && v + 0 >= lo && v + 0 <= hi) }'; then
    echo "  OK: ${label} = ${value} (expected ${lo} to ${hi})"
    return 0
  fi
  echo "  FAIL: ${label} = ${value:-nothing} (expected ${lo} to ${hi})"
  return 1
}

# check_equal LABEL VALUE EXPECTED: fails unless the two are the same text.
check_equal() {
  local label="$1" value="$2" expected="$3"
  if [[ "$value" == "$expected" ]]; then
    echo "  OK: ${label} = ${value}"
    return 0
  fi
  echo "  FAIL: ${label} = ${value:-nothing} (expected ${expected})"
  return 1
}

# check_less LABEL VALUE LIMIT: fails unless VALUE < LIMIT (both numbers).
check_less() {
  local label="$1" value="$2" limit="$3"
  if awk -v v="$value" -v l="$limit" 'BEGIN { exit !(v != "" && l != "" && v + 0 < l + 0) }'; then
    echo "  OK: ${label} = ${value} (below ${limit})"
    return 0
  fi
  echo "  FAIL: ${label} = ${value:-nothing} (expected below ${limit:-nothing})"
  return 1
}

verify_directory() {
  local d="$1"
  local bn
  bn="$(basename "$d")"

  if [[ ! -d "$d" ]]; then
    echo "  FAIL: MISSING directory: ${bn}"
    return 1
  fi
  local count
  count="$(find "$d" -maxdepth 1 -type f | wc -l)"
  echo "  FOUND: ${bn}/ (${count} files)"
  if [[ "$count" -eq 0 ]]; then
    echo "  WARN: directory is empty: ${bn}"
  fi
  return 0
}

# ── Verification & run ─────────────────────────────────────────────

verify_outputs() {
  local outputs_json="$1"
  python3 - "$outputs_json" <<'PY'
import json, os, sys
from urllib.parse import urlparse

with open(sys.argv[1], "r", encoding="utf-8") as f:
    data = json.load(f)

paths = []
def add_path(p):
    if not p: return
    if p.startswith("file://"): p = urlparse(p).path
    paths.append(p)

def walk(obj):
    if obj is None: return
    if isinstance(obj, dict):
        if obj.get("class") in ("File", "Directory"):
            add_path(obj.get("path") or obj.get("location"))
        else:
            for v in obj.values(): walk(v)
    elif isinstance(obj, list):
        for v in obj: walk(v)

walk(data)
paths = [p for p in paths if p]
if not paths:
    print("no outputs found"); sys.exit(2)
missing = [p for p in paths if not os.path.exists(p)]
if missing:
    print("missing outputs:", ", ".join(missing)); sys.exit(3)

# Warn about empty array outputs (may indicate glob pattern mismatches)
empty_arrays = [k for k, v in data.items() if isinstance(v, list) and len(v) == 0]
if empty_arrays:
    print("WARNING: empty array outputs:", ", ".join(empty_arrays), file=sys.stderr)

print("ok")
PY
}

RUN_TOOL_STATUS=0

run_tool() {
  local name="$1" job_file="$2" cwl_file="$3"
  local tool_out_dir="${OUT_DIR}/${name}"
  local log_file="${LOG_DIR}/${name}.log"
  local out_json="${tool_out_dir}/outputs.json"
  local status="FAIL"

  mkdir -p "$tool_out_dir"

  echo "── ${name} ──────────────────────────────────"
  echo "  CWL:  ${cwl_file}"
  echo "  Job:  ${job_file}"

  # Validate (run from /tmp to avoid Docker+WSL os.getcwd() breakage)
  if ! (cd /tmp && "$CWLTOOL_BIN" --validate "$cwl_file") >>"$log_file" 2>&1; then
    echo "  Result: FAIL (CWL validation failed)"
    RUN_TOOL_STATUS=1
    echo -e "${name}\tFAIL" >>"$SUMMARY_FILE"
    return 0
  fi

  # Execute (run from /tmp to avoid Docker+WSL os.getcwd() breakage)
  if (cd /tmp && "$CWLTOOL_BIN" "${CWLTOOL_ARGS[@]}" --outdir "$tool_out_dir" "$cwl_file" "$job_file") \
      >"$out_json" 2>"$log_file"; then
    if verify_outputs "$out_json" >>"$log_file" 2>&1; then
      status="PASS"
    fi
  fi

  if [[ "$status" == "PASS" ]]; then
    RUN_TOOL_STATUS=0
    echo "  Result: PASS"
  else
    RUN_TOOL_STATUS=1
    echo "  Result: FAIL (see ${log_file})"
  fi
  echo -e "${name}\t${status}" >>"$SUMMARY_FILE"
  return 0
}

# ── Data preparation ───────────────────────────────────────────────

prepare_fsl_data() {
  local t1="${DATA_DIR}/MNI152_T1_1mm.nii.gz"
  local t1_2mm="${DATA_DIR}/MNI152_T1_2mm.nii.gz"
  local t1_brain="${DATA_DIR}/MNI152_T1_1mm_brain.nii.gz"
  local t1_2mm_brain="${DATA_DIR}/MNI152_T1_2mm_brain.nii.gz"
  local t1_mask="${DATA_DIR}/MNI152_T1_1mm_brain_mask.nii.gz"
  local t1_2mm_mask="${DATA_DIR}/MNI152_T1_2mm_brain_mask_dil.nii.gz"

  if [[ ! -f "$t1" ]]; then
    echo "Copying MNI152 from FSL container..."
    copy_from_fsl_image "data/standard/MNI152_T1_1mm.nii.gz" "$t1" || true
  fi
  if [[ ! -f "$t1_2mm" ]]; then
    copy_from_fsl_image "data/standard/MNI152_T1_2mm.nii.gz" "$t1_2mm" || true
  fi
  if [[ ! -f "$t1_brain" ]]; then
    copy_from_fsl_image "data/standard/MNI152_T1_1mm_brain.nii.gz" "$t1_brain" || true
  fi
  if [[ ! -f "$t1_2mm_brain" ]]; then
    copy_from_fsl_image "data/standard/MNI152_T1_2mm_brain.nii.gz" "$t1_2mm_brain" \
      || copy_from_fsl_image "data/fsl-mni152-templates/MNI152_T1_2mm_brain.nii.gz" "$t1_2mm_brain" \
      || true
  fi
  if [[ ! -f "$t1_mask" ]]; then
    copy_from_fsl_image "data/standard/MNI152_T1_1mm_brain_mask.nii.gz" "$t1_mask" || true
  fi
  if [[ ! -f "$t1_2mm_mask" ]]; then
    copy_from_fsl_image "data/standard/MNI152_T1_2mm_brain_mask_dil.nii.gz" "$t1_2mm_mask" || true
  fi

  # Export paths for scripts
  T1W="$t1"
  T1W_2MM="$t1_2mm"
  T1W_BRAIN="$t1_brain"
  T1W_2MM_BRAIN="$t1_2mm_brain"
  T1W_MASK="$t1_mask"
  T1W_2MM_MASK="$t1_2mm_mask"
}

prepare_ants_data() {
  prepare_fsl_data  # ANTs uses same MNI152 source

  local t1_res="${DERIVED_DIR}/t1_${RES_MM}mm.nii.gz"
  local mask="${DERIVED_DIR}/t1_mask.nii.gz"
  local mask_erode="${DERIVED_DIR}/t1_mask_erode.nii.gz"
  local label1_temp="${DERIVED_DIR}/label_gm_temp.nii.gz"
  local label1="${DERIVED_DIR}/label_gm.nii.gz"
  local label2="${DERIVED_DIR}/label_wm.nii.gz"
  local segmentation="${DERIVED_DIR}/segmentation.nii.gz"
  local gm_prob="${DERIVED_DIR}/gm_prob.nii.gz"
  local wm_prob="${DERIVED_DIR}/wm_prob.nii.gz"
  local priors_dir="${DERIVED_DIR}/priors"

  if [[ ! -f "$t1_res" ]]; then
    echo "Downsampling T1 to ${RES_MM}mm for ANTs tests..."
    docker_ants ResampleImage 3 "$T1W" "$t1_res" "${RES_MM}x${RES_MM}x${RES_MM}" 0 0
  fi
  if [[ ! -f "$mask" ]]; then
    docker_ants ThresholdImage 3 "$t1_res" "$mask" 0.01 100000 1 0
  fi
  if [[ ! -f "$mask_erode" ]]; then
    docker_ants ImageMath 3 "$mask_erode" ME "$mask" 1
  fi
  if [[ ! -f "$label1_temp" ]]; then
    docker_ants ImageMath 3 "$label1_temp" - "$mask" "$mask_erode"
  fi
  if [[ ! -f "$label1" ]]; then
    docker_ants ImageMath 3 "$label1" m "$label1_temp" 2
  fi
  if [[ ! -f "$label2" ]]; then
    docker_ants ImageMath 3 "$label2" m "$mask_erode" 3
  fi
  if [[ ! -f "$segmentation" ]]; then
    docker_ants ImageMath 3 "$segmentation" + "$label1" "$label2"
  fi
  if [[ ! -f "$gm_prob" ]]; then
    docker_ants ThresholdImage 3 "$label1" "$gm_prob" 1.5 2.5 1 0
  fi
  if [[ ! -f "$wm_prob" ]]; then
    docker_ants ThresholdImage 3 "$label2" "$wm_prob" 2.5 3.5 1 0
  fi

  mkdir -p "$priors_dir"
  if [[ ! -f "${priors_dir}/priors6.nii.gz" ]]; then
    docker_ants Atropos \
      -d 3 -a "$t1_res" -x "$mask" \
      -i "kmeans[6]" -c "[3,0.001]" -m "[0.1,1x1x1]" \
      -o "[${priors_dir}/priors_seg.nii.gz,${priors_dir}/priors%d.nii.gz]"
  fi

  T1_RES="$t1_res"
  ANTS_MASK="$mask"
  ANTS_SEGMENTATION="$segmentation"
  ANTS_GM_PROB="$gm_prob"
  ANTS_WM_PROB="$wm_prob"
  ANTS_PRIORS_DIR="$priors_dir"
}

prepare_freesurfer_data() {
  local fs_data_dir="${ROOT_DIR}/tests/data/freesurfer"
  local fs_subjects="${SCRIPT_DIR}/data/subjects"

  # License
  if [[ -z "$LICENSE_FILE" && -f "${fs_data_dir}/license.txt" ]]; then
    LICENSE_FILE="${fs_data_dir}/license.txt"
  fi
  if [[ -z "$LICENSE_FILE" || ! -f "$LICENSE_FILE" ]]; then
    die "FreeSurfer license not found. Set FS_LICENSE or place license.txt at ${fs_data_dir}/license.txt"
  fi

  # Download bert if needed
  local src_bert="${ROOT_DIR}/tests/data/freesurfer/subjects/bert"
  if [[ ! -d "$src_bert" ]]; then
    "${ROOT_DIR}/utils/download_freesurfer_test_data.sh" || true
  fi
  if [[ ! -d "$src_bert" ]]; then
    die "bert subject not found at ${src_bert}"
  fi

  # Writable copy
  mkdir -p "$fs_subjects"
  if [[ ! -d "${fs_subjects}/bert" ]]; then
    cp -a "$src_bert" "${fs_subjects}/"
  fi

  # Copy classifier for mris_ca_label
  CLASSIFIER_GCS="${DERIVED_DIR}/lh.curvature.buckner40.filled.desikan_killiany.2010-03-25.gcs"
  if [[ ! -f "$CLASSIFIER_GCS" ]]; then
    copy_from_fs_image "average/lh.curvature.buckner40.filled.desikan_killiany.2010-03-25.gcs" "$CLASSIFIER_GCS" || true
  fi

  FS_SUBJECTS_DIR="$fs_subjects"
  FS_SUBJECT="bert"
  FS_SUBJECT_DIR="${fs_subjects}/bert"
  FS_LICENSE="$LICENSE_FILE"

  # Ensure sphere.reg alias exists
  local sphere_reg="${FS_SUBJECT_DIR}/surf/lh.sphere.reg"
  local sphere_reg_alias="${FS_SUBJECT_DIR}/surf/lh.${FS_SUBJECT}.sphere.reg"
  if [[ -f "$sphere_reg" && ! -f "$sphere_reg_alias" ]]; then
    cp "$sphere_reg" "$sphere_reg_alias"
  fi
}

# Small volumes for the FreeSurfer registration tests: bert's brain.mgz at 4 mm
# (64 voxels per side), and a copy of it turned by 6 degrees and shifted by 3 mm,
# so that a registration of the two has a known answer and runs in seconds.
prepare_freesurfer_small_volumes() {
  prepare_freesurfer_data
  local d="${DERIVED_DIR}/fs_small"
  mkdir -p "$d"

  FS_SMALL_BRAIN="${d}/brain_ds.mgz"
  FS_SMALL_BRAIN_MOVED="${d}/brain_ds_moved.mgz"
  FS_IDENTITY_LTA="${d}/identity.lta"

  if [[ ! -f "$FS_SMALL_BRAIN" ]]; then
    echo "Creating small FreeSurfer test volumes..."
    docker_fs mri_convert -ds 4 4 4 "${FS_SUBJECT_DIR}/mri/brain.mgz" "$FS_SMALL_BRAIN" \
      > "${d}/prepare.log" 2>&1 || die "mri_convert failed (see ${d}/prepare.log)"
  fi
  if [[ ! -f "$FS_SMALL_BRAIN_MOVED" ]]; then
    docker_fs mri_vol2vol --mov "$FS_SMALL_BRAIN" --targ "$FS_SMALL_BRAIN" --regheader \
      --rot 0 0 6 --trans 3 0 0 --o "$FS_SMALL_BRAIN_MOVED" \
      >> "${d}/prepare.log" 2>&1 || die "mri_vol2vol failed (see ${d}/prepare.log)"
  fi
  if [[ ! -f "$FS_IDENTITY_LTA" ]]; then
    docker_fs lta_convert --inlta identity.nofile --src "$FS_SMALL_BRAIN_MOVED" --trg "$FS_SMALL_BRAIN" \
      --outlta "$FS_IDENTITY_LTA" >> "${d}/prepare.log" 2>&1 || die "lta_convert failed (see ${d}/prepare.log)"
  fi
}

# Mean absolute difference between two volumes on the same grid, with
# FreeSurfer's mris_calc. Prints the number, or nothing when it could not be computed.
fs_mean_abs_diff() {
  local a="$1" b="$2"
  local tmp="${DERIVED_DIR}/fs_small/diff_$$"
  mkdir -p "${DERIVED_DIR}/fs_small"
  { docker_fs mris_calc -o "${tmp}_sub.mgz" "$a" sub "$b" 2>&1 || true; } > "${tmp}.log"
  { docker_fs mris_calc -o "${tmp}_abs.mgz" "${tmp}_sub.mgz" abs 2>&1 || true; } >> "${tmp}.log"
  { docker_fs mris_calc "${tmp}_abs.mgz" mean 2>&1 || true; } \
    | { grep -i 'mean' || true; } | { grep -oE '[0-9]+\.[0-9]+' || true; } | tail -n 1
  rm -f "${tmp}_sub.mgz" "${tmp}_abs.mgz" "${tmp}.log"
}

# Size of a volume as mri_info prints it, for example "64 64 64 1".
fs_volume_dims() {
  { docker_fs mri_info --dim "$1" 2>&1 || true; } | { grep -E '^[0-9]+ [0-9]+ [0-9]+' || true; } | tail -n 1
}

# Number of vertices of a surface (FreeSurfer or GIFTI), from mris_info.
fs_surface_vertices() {
  # A FreeSurfer surface gives a "num vertices" line. A GIFTI surface gives a
  # dump of its arrays instead: the size of the point array is the count.
  { docker_fs mris_info "$1" 2>&1 || true; } | awk '
    !n && /^num vertices/ { v = $0; gsub(/[^0-9]/, "", v); n = v }
    /NIFTI_INTENT_POINTSET/ { pointset = 1 }
    !n && pointset && /dims +=/ { v = $0; sub(/.*= */, "", v); sub(/,.*/, "", v); n = v }
    END { if (n) print n }
  '
}

prepare_afni_data() {
  prepare_fsl_data  # AFNI uses MNI152 T1 from FSL
}

# ── Initialization ─────────────────────────────────────────────────

# Resolve cwltool
if ! command -v "$CWLTOOL_BIN" >/dev/null 2>&1; then
  if [[ -x "${HOME}/miniconda3/bin/cwltool" ]]; then
    CWLTOOL_BIN="${HOME}/miniconda3/bin/cwltool"
  fi
fi

require_cmd "$CWLTOOL_BIN"
require_cmd "$CONTAINER_ENGINE"
require_cmd python3

setup_dirs
