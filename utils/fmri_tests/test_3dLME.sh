#!/usr/bin/env bash
# Test: AFNI 3dLME (Linear Mixed-Effects Modeling)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/_common.sh"

TOOL="3dLME"
LIB="afni"
CWL="${CWL_DIR}/${LIB}/${TOOL}.cwl"

CWLTOOL_ARGS+=(--disable-pull)
CWLTOOL_ARGS+=(--preserve-environment AFNI_OUTPUT_TYPE)

prepare_afni_fmri_data

# Four real volumes of the BOLD run. The ANOVA volumes hold one value each, so the
# model fits them without any residual, and lme() of current nlme releases stops
# on that with "system is computationally singular".
LME_INPUTS=()
for i in 1 2 3 4; do
  vol="${DERIVED_DIR}/lme_in_${i}.nii.gz"
  [[ -f "$vol" ]] || docker_afni 3dTcat -prefix "$vol" "${BOLD_CLIP_RES}[$(( (i - 1) * 5 ))]" \
    > "${LOG_DIR}/${TOOL}_prepare.log" 2>&1 || die "could not make ${vol} (see ${LOG_DIR}/${TOOL}_prepare.log)"
  LME_INPUTS+=("$vol")
done

make_template "$CWL" "$TOOL"

cat > "${JOB_DIR}/${TOOL}.yml" <<EOF
prefix: "lme_out"
table:
  - subj: "S1"
    cond: "A"
    input_file:
      class: File
      path: "${LME_INPUTS[0]}"
  - subj: "S1"
    cond: "B"
    input_file:
      class: File
      path: "${LME_INPUTS[1]}"
  - subj: "S2"
    cond: "A"
    input_file:
      class: File
      path: "${LME_INPUTS[2]}"
  - subj: "S2"
    cond: "B"
    input_file:
      class: File
      path: "${LME_INPUTS[3]}"
model: "Cond"
ranEff: "~1|Subj"
mask:
  class: File
  path: "${LME_MASK}"
jobs: 1
EOF

run_tool "$TOOL" "${JOB_DIR}/${TOOL}.yml" "$CWL"

# ── Verify outputs ────────────────────────────────────────────────
echo "── Verifying ${TOOL} outputs ──"
TOOL_OUT="${OUT_DIR}/${TOOL}"

verify_afni "${TOOL_OUT}/lme_out+orig.HEAD"
verify_log "$TOOL"
