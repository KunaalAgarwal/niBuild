#!/usr/bin/env bash
# Test: FreeSurfer mris_convert (Surface Format Conversion)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="mris_convert"
LIB="freesurfer"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

prepare_freesurfer_data

make_template "$CWL" "$TOOL"

SURF_DIR="${FS_SUBJECT_DIR}/surf"
LABEL_DIR="${FS_SUBJECT_DIR}/label"
for f in "${SURF_DIR}/lh.white" "${SURF_DIR}/rh.white" "${SURF_DIR}/lh.thickness" \
         "${LABEL_DIR}/lh.aparc.annot" "${LABEL_DIR}/lh.cortex.label"; do
  [[ -f "$f" ]] || die "Missing ${f}"
done

lh_vertices="$(fs_surface_vertices "${SURF_DIR}/lh.white")"
rh_vertices="$(fs_surface_vertices "${SURF_DIR}/rh.white")"
echo "  Vertices: lh.white ${lh_vertices:-unknown}, rh.white ${rh_vertices:-unknown}"

# write_job NAME: the inputs every case shares; the case adds its own lines
write_job() {
  cat > "${JOB_DIR}/$1.yml" <<EOF
subjects_dir:
  class: Directory
  path: "${FS_SUBJECTS_DIR}"
  writable: true
fs_license:
  class: File
  path: "${FS_LICENSE}"
in_file:
  class: File
  path: "${SURF_DIR}/lh.white"
EOF
  cat >> "${JOB_DIR}/$1.yml"
}

# ── Test 1: a surface to GIFTI ─────────────────────────────────
write_job "$TOOL" <<EOF
out_file: "lh.white.surf.gii"
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/lh.white.surf.gii"
check_equal "vertices" "$(fs_surface_vertices "${dir}/lh.white.surf.gii")" "$lh_vertices"
verify_log "$TOOL"

# ── Test 2: the same in scanner coordinates ────────────────────
write_job "${TOOL}_scanner" <<EOF
out_file: "lh.white.scanner.surf.gii"
to_scanner: true
EOF

run_tool "${TOOL}_scanner" "${JOB_DIR}/${TOOL}_scanner.yml" "$CWL"

echo "── Verifying ${TOOL}_scanner outputs ──"
dir="${OUT_DIR}/${TOOL}_scanner"
verify_file "${dir}/lh.white.scanner.surf.gii"
check_equal "vertices" "$(fs_surface_vertices "${dir}/lh.white.scanner.surf.gii")" "$lh_vertices"
verify_log "${TOOL}_scanner"

# ── Test 3: a scalar overlay (thickness) ───────────────────────
write_job "${TOOL}_overlay" <<EOF
out_file: "lh.thickness.shape.gii"
curv_file:
  class: File
  path: "${SURF_DIR}/lh.thickness"
EOF

run_tool "${TOOL}_overlay" "${JOB_DIR}/${TOOL}_overlay.yml" "$CWL"

echo "── Verifying ${TOOL}_overlay outputs ──"
dir="${OUT_DIR}/${TOOL}_overlay"
verify_file "${dir}/lh.thickness.shape.gii"
verify_log "${TOOL}_overlay"

# ── Test 4: an annotation ──────────────────────────────────────
write_job "${TOOL}_annot" <<EOF
out_file: "lh.aparc.label.gii"
annot_file:
  class: File
  path: "${LABEL_DIR}/lh.aparc.annot"
EOF

run_tool "${TOOL}_annot" "${JOB_DIR}/${TOOL}_annot.yml" "$CWL"

echo "── Verifying ${TOOL}_annot outputs ──"
dir="${OUT_DIR}/${TOOL}_annot"
verify_file "${dir}/lh.aparc.label.gii"
verify_log "${TOOL}_annot"

# ── Test 5: a label file with its name ─────────────────────────
write_job "${TOOL}_label" <<EOF
out_file: "lh.cortex.label.gii"
label_file:
  class: File
  path: "${LABEL_DIR}/lh.cortex.label"
label_name: "cortex"
EOF

run_tool "${TOOL}_label" "${JOB_DIR}/${TOOL}_label.yml" "$CWL"

echo "── Verifying ${TOOL}_label outputs ──"
dir="${OUT_DIR}/${TOOL}_label"
verify_file "${dir}/lh.cortex.label.gii"
verify_log "${TOOL}_label"

# ── Test 6: two surfaces combined into one ─────────────────────
write_job "${TOOL}_combine" <<EOF
second_in_file:
  class: File
  path: "${SURF_DIR}/rh.white"
out_file: "both.white.surf.gii"
combinesurfs: true
EOF

run_tool "${TOOL}_combine" "${JOB_DIR}/${TOOL}_combine.yml" "$CWL"

echo "── Verifying ${TOOL}_combine outputs ──"
dir="${OUT_DIR}/${TOOL}_combine"
verify_file "${dir}/both.white.surf.gii"
check_equal "vertices (left plus right)" \
  "$(fs_surface_vertices "${dir}/both.white.surf.gii")" "$(( lh_vertices + rh_vertices ))"
verify_log "${TOOL}_combine"

# ── Test 7: the neighbours of each vertex, as text ─────────────
write_job "${TOOL}_neighbours" <<EOF
out_file: "lh.white.neighbours.asc"
vertex: true
EOF

run_tool "${TOOL}_neighbours" "${JOB_DIR}/${TOOL}_neighbours.yml" "$CWL"

echo "── Verifying ${TOOL}_neighbours outputs ──"
dir="${OUT_DIR}/${TOOL}_neighbours"
verify_file "${dir}/lh.white.neighbours.asc"
# One row per vertex
check_equal "rows" "$(wc -l < "${dir}/lh.white.neighbours.asc" | tr -d ' ')" "$lh_vertices"
verify_log "${TOOL}_neighbours"
