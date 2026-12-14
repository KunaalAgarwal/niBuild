#!/usr/bin/env bash
# Test: wb_command -surface-affine-regression (Affine Between Two Surfaces)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="wb_command_surface_affine_regression"
LIB="connectome_workbench"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

setup_dirs
prepare_wb_surface_data

make_template "$CWL" "$TOOL"

# The target is the source after a known affine (scale 1.1, shift 5, 3, -2).
# The regression must give that affine back.
cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
source_surface:
  class: File
  path: ${WB_SPHERE_L}
target_surface:
  class: File
  path: ${WB_SPHERE_MOVED}
output_affine: affine.txt
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ─────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
dir="${OUT_DIR}/${TOOL}"
verify_file "${dir}/affine.txt"
if awk '
    NR == FNR { for (i = 1; i <= 4; i++) want[FNR, i] = $i; next }
    FNR <= 3 { rows++; for (i = 1; i <= 4; i++) { d = $i - want[FNR, i]; if (d < 0) d = -d; if (d > 0.001) bad = 1 } }
    END { exit (bad || rows != 3) ? 1 : 0 }
  ' "$WB_AFFINE_KNOWN" "${dir}/affine.txt"; then
  echo "  OK: the affine matches the known one"
else
  echo "  FAIL: the affine differs from the known one:"
  cat "${dir}/affine.txt"
  exit 1
fi
verify_log "$TOOL"
