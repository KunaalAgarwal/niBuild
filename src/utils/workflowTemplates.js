/**
 * Template generators for the CWL workflow bundle export.
 * Each function produces a text file for the exported ZIP.
 */
import { runScriptSections } from './executionSettings.js';

/* ====================================================================
 *  Execution template (Toil on Slurm, tools in Singularity/Apptainer)
 * ==================================================================== */

/** Wrap text in single quotes for bash, so nothing inside it is interpreted. */
const shQuote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

/** Replace everything but plain printable characters, for text that a script prints. */
const printable = (text) => String(text).replace(/[^\x20-\x7e]/g, '?');

/** Image references containing anything else are reported by the generated script, not downloaded. */
const SAFE_IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/;

/**
 * The file name under which the runner looks for the image of a
 * `dockerPull: <image>` hint in the image folder (CWL_SINGULARITY_CACHE). This
 * is the scheme of the cwl-utils release that TESTED_TOIL_VERSION installs
 * (`SingularityImagePuller` in cwl_utils/image_puller.py, called from
 * cwltool/singularity.py): ":latest" is added to a reference without a colon,
 * then every "_" becomes "___" and every "/" becomes "_s_". The colon stays,
 * and so does the "@" of a reference by digest.
 *
 * The runner also finds a file under the names that older releases used, but
 * only to link or copy it to this name, so a file stored under another name
 * can end up on disk twice.
 */
export const sifFileName = (image) =>
    `${(image.includes(':') ? image : `${image}:latest`).replace(/_/g, '___').replace(/\//g, '_s_')}.sif`;

/**
 * The image in which the runner evaluates JavaScript expressions on a machine
 * without a "node" of its own, and the file name it looks for
 * (cwl_utils/sandboxjs.py of the same release).
 */
const JAVASCRIPT_IMAGE = { file: 'node_alpine.sif', image: 'docker.io/node:alpine' };

/**
 * The Toil release that an exported workflow runs with. run_workflow.sh uses a
 * toil-cwl-runner of exactly this release, and installs it when there is none.
 * When this changes:
 *  - check TOIL_PINNED_CWLTOOL, TOIL_MIN_PYTHON and TOIL_PYTHON_VERSIONS;
 *  - write the list of Toil options again (scripts/exportToilOptions.py) and
 *    the versions of everything Toil needs (scripts/exportToilConstraints.py);
 *  - check the image file naming: `sifFileName` and JAVASCRIPT_IMAGE have to
 *    match the cwl-utils that the new release installs
 *    (node utils/execution_tests/test_settings.mjs compares them with the
 *    installed one).
 */
export const TESTED_TOIL_VERSION = '9.6.0';

/** The cwltool release that TESTED_TOIL_VERSION fixes its CWL engine at (the "cwl" extra of Toil). */
export const TOIL_PINNED_CWLTOOL = '3.3.20260925135507';

/** The oldest Python that TESTED_TOIL_VERSION installs on (its Requires-Python). */
export const TOIL_MIN_PYTHON = '3.10';

/** The Python versions that TESTED_TOIL_VERSION names as supported (its classifiers). */
const TOIL_PYTHON_VERSIONS = ['3.10', '3.11', '3.12', '3.13', '3.14'];

/**
 * The Python that run_workflow.sh installs for Toil when the machine has no
 * Toil of the tested release. public/scripts/toil-constraints.txt is written
 * for this version.
 */
export const MANAGED_PYTHON_VERSION = '3.12';

/**
 * The uv release that run_workflow.sh downloads to install that Python and
 * Toil, and the SHA-256 of its two Linux archives (static builds, which do not
 * depend on the C library of the machine):
 *   uv-<architecture>-unknown-linux-musl.tar.gz
 * from https://github.com/astral-sh/uv/releases/download/<version>/. The
 * checksums are the ones published beside each archive (<archive>.sha256).
 */
export const UV_VERSION = '0.13.15';
export const UV_SHA256 = {
    x86_64: '9312d81a64fc84137f4dadcd7159dbe5d646abb5d1d409a7f3c5a3ba2f6eed3b',
    aarch64: 'eab6756903bfbaf27015064efa62cf673666824af90cae099f5ba309005fd133',
};

/** The Pythons of the machine that run_workflow.sh tries when it cannot install its own, best first. */
const HOST_PYTHON_COMMANDS = [
    MANAGED_PYTHON_VERSION,
    ...TOIL_PYTHON_VERSIONS.filter((version) => version !== MANAGED_PYTHON_VERSION).reverse(),
]
    .map((version) => `python${version}`)
    .concat(['python3', 'python']);

/**
 * run_workflow.sh: prepares what the workflow needs and runs it with Toil.
 * `dockerImages` are the image references as the workflow's CWL names them.
 * `execution` holds the workspace's execution settings (see
 * utils/executionSettings.js); without any, the script runs with its defaults.
 */
export const generateRunWorkflowSh = (safeWorkflowName, runtimeInputs, dockerImages, execution = null) => {
    const sections = runScriptSections(execution);
    const workflowFile = `workflows/${safeWorkflowName}.cwl`;
    const jobFile = `workflows/${safeWorkflowName}_job.yml`;
    const resultsAsTyped = printable(sections.resultsDirText);

    const inputLines =
        runtimeInputs.length > 0
            ? [
                  `File inputs (set them in ${jobFile} before running):`,
                  ...runtimeInputs.map(({ name, type, isArray }) => `  ${name}  (${isArray ? `${type}[]` : type})`),
              ]
            : ['All inputs are pre-configured. No file inputs need to be set.'];
    const inputSection = inputLines.map((line) => `  say ${shQuote(line)}`).join('\n');

    const invalid = dockerImages.filter((img) => !SAFE_IMAGE_REFERENCE.test(img));
    const fetchLines = (
        invalid.length > 0
            ? [
                  `echo 'Error: this workflow names a tool image that cannot be downloaded as written:' >&2`,
                  ...invalid.map((img) => `echo ${shQuote(`  ${printable(img)}`)} >&2`),
                  `echo 'Choose a valid version for that tool in niBuild, then export the workflow again.' >&2`,
                  'exit 1',
              ]
            : dockerImages.map((img) => `fetch ${shQuote(sifFileName(img))} ${shQuote(img)}`)
    ).join('\n');

    const setupSection = sections.setup || '# (No setup commands or environment variables were set for this workflow.)';

    const toilOptions =
        sections.toilOptionWords.length > 0
            ? `  # Toil options (set in niBuild's Execution tab). They follow the defaults of
  # this script and come before the options of the command line. Where two name
  # the same option, the later one wins.
  toil_options=(
${sections.toilOptionWords.map((word) => `    ${word}`).join('\n')}
  )

`
            : '';

    const slurmExports =
        sections.slurmExports.length > 0
            ? `if [ "$BATCH_SYSTEM" = slurm ]; then
  # Settings for the Slurm jobs of the steps (set in niBuild's Execution tab).
  # Toil reads them from the environment.
${sections.slurmExports.map((line) => `  ${line}`).join('\n')}
fi

`
            : '';

    return `#!/usr/bin/env bash
# Run this workflow with Toil (toil-cwl-runner): each step becomes a Slurm job,
# and the tools run in Singularity/Apptainer containers.
#
#     bash run_workflow.sh              prepare what is missing, then run in the background
#     bash run_workflow.sh --status     how the run is doing
#     bash run_workflow.sh --local      run on this machine, without Slurm
#     bash run_workflow.sh --help       every option
#
# Needs bash, curl or wget, and the "singularity" or "apptainer" command.
# Python and Toil ${TESTED_TOIL_VERSION} are installed by this script on its first run, into
# ~/niBuild, which all niBuild workflows of this account share (NIBUILD_HOME
# names another folder). Nothing else has to be installed.
#
# Inputs and parameters:  ${jobFile}
# Results:                ${resultsAsTyped}
set -euo pipefail

BUNDLE_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_NAME="$(basename "\${BASH_SOURCE[0]}")"
SCRIPT="$BUNDLE_DIR/$SCRIPT_NAME"
cd "$BUNDLE_DIR"

WORKFLOW='${workflowFile}'
JOB_FILE='${jobFile}'

# The Toil release this workflow runs with. Toil fixes its CWL engine (cwltool)
# at one exact version, so this release gives both.
TOIL_VERSION='${TESTED_TOIL_VERSION}'
# What this script installs when it finds no Toil of that release.
MANAGED_PYTHON='${MANAGED_PYTHON_VERSION}'
MIN_PYTHON='${TOIL_MIN_PYTHON}'
UV_VERSION='${UV_VERSION}'
UV_SHA256_X86_64='${UV_SHA256.x86_64}'
UV_SHA256_AARCH64='${UV_SHA256.aarch64}'
# What to do when a previous run did not finish: ask, continue or fresh (set in
# niBuild's Execution tab). --continue and --fresh decide it for one run.
ON_UNFINISHED_RUN='${sections.onUnfinishedRun}'

JOB_STORE="$BUNDLE_DIR/.toil_jobstore"
WORK_DIR="$BUNDLE_DIR/.toil_work"
LOG_DIR="$BUNDLE_DIR/logs"
LEADER_LOG="$LOG_DIR/leader.log"
STEP_LOG_DIR="$LOG_DIR/steps"
STATE_FILE="$BUNDLE_DIR/.nibuild_run"
THIS_HOST="$(hostname 2>/dev/null || uname -n)"

# The runtime folder: what this script installs, shared by all niBuild workflows
# of this account. It has to be on a filesystem that the compute nodes see.
if [ -z "\${NIBUILD_HOME:-}" ]; then
  if [ -z "\${HOME:-}" ]; then
    echo 'Error: HOME is not set, so there is no place for the runtime folder.' >&2
    echo 'Set NIBUILD_HOME to the folder to use.' >&2
    exit 1
  fi
  NIBUILD_HOME="$HOME/niBuild"
fi
IMAGE_DIR="\${CWL_SINGULARITY_CACHE:-$NIBUILD_HOME/images}"
for folder in "$NIBUILD_HOME" "$IMAGE_DIR"; do
  case "$folder" in
    /*) ;;
    *)
      echo "Error: NIBUILD_HOME and CWL_SINGULARITY_CACHE have to be full paths (found: $folder)." >&2
      exit 1
      ;;
  esac
done
TOIL_ENV="$NIBUILD_HOME/toil-$TOIL_VERSION"

say() { printf '%s\\n' "$*"; }

usage() {
  say "Usage:  bash $SCRIPT_NAME [options] [toil-cwl-runner options]"
  say ''
  say 'Runs this workflow with Toil: each step becomes a Slurm job, and the tools run'
  say 'in Singularity/Apptainer containers. What the run needs (Python, Toil, the tool'
  say 'images) is installed on the first run. Later runs need no internet access.'
  say ''
  say '  (no option)       prepare what is missing, then run on Slurm in the background'
  say '  --prepare         prepare and stop: Python, Toil, the tool images and a check'
  say '                    of the workflow'
  say '  --local           run on this machine without Slurm, in the foreground'
  say '  --continue        continue the previous run, which did not finish'
  say '  --fresh           discard what the previous run left behind and start over'
  say '  --outdir DIR      write the results to DIR'
  say '  --foreground      stay in the terminal until the workflow ends'
  say '  --detach          run in the background (what a run on Slurm does anyway)'
  say '  --status          say whether the run is active and show the end of its log'
  say '  --stop            stop the run'
  say '  --remove-runtime  delete the Python, uv and Toil that this script installed'
  say '  --remove-images   delete the tool images that this script downloaded'
  say '  --help            show this text'
  say ''
  say 'Every other option is passed on to toil-cwl-runner, after the options that'
  say 'were set for this workflow in niBuild:'
  say '  https://toil.readthedocs.io/en/latest/cwl/running.html'
  say ''
${inputSection}
  say ''
  say 'Parameters and file paths:  ${jobFile}'
  if [ -n "$results_arg" ]; then
    say "Results folder:             $results_arg  (from the command line)"
  elif [ -n "\${NIBUILD_RESULTS_DIR:-}" ]; then
    say "Results folder:             $NIBUILD_RESULTS_DIR  (from NIBUILD_RESULTS_DIR)"
  else
    say ${shQuote(`Results folder:             ${resultsAsTyped}`)}
  fi
  say "A results folder that does not start with / is inside $BUNDLE_DIR."
  say ''
  say 'Shared by all niBuild workflows of this account:'
  say "  $NIBUILD_HOME"
  say '      Python and Toil (NIBUILD_HOME names another folder)'
  say "  $IMAGE_DIR"
  say '      the tool images (CWL_SINGULARITY_CACHE names another folder)'
  say ''
  say "A run writes what Toil reports to $LEADER_LOG"
  say "and the output of each Slurm job to $STEP_LOG_DIR."
}

# ── The state file: what is known about the last run in this folder ──

# The value recorded for the key $1, or nothing.
state_value() {
  local key value
  if [ ! -f "$STATE_FILE" ]; then
    return 0
  fi
  while IFS='=' read -r key value; do
    if [ "$key" = "$1" ]; then
      printf '%s\\n' "$value"
      return 0
    fi
  done < "$STATE_FILE"
  return 0
}

# Replace the state file by the lines given (key=value each).
write_state() {
  local line
  for line in "$@"; do
    printf '%s\\n' "$line"
  done > "$STATE_FILE.tmp-$$"
  mv -f "$STATE_FILE.tmp-$$" "$STATE_FILE"
}

# The time from $1 to $2 (both in seconds since 1970) in words.
elapsed() {
  local from="$1" to="$2" seconds
  case "$from" in '' | *[!0-9]*) printf 'an unknown time'; return 0 ;; esac
  case "$to" in '' | *[!0-9]*) printf 'an unknown time'; return 0 ;; esac
  seconds=$((to - from))
  if [ "$seconds" -lt 0 ]; then
    # The clock of the machine was set back in between.
    seconds=0
  fi
  printf '%dh %02dm %02ds' "$((seconds / 3600))" "$((seconds % 3600 / 60))" "$((seconds % 60))"
}

# Whether the run that the state file records is still going: 0 yes, 1 no,
# 2 it was started on another machine, so it cannot be checked from here.
recorded_run() {
  local pid host
  if [ "$(state_value state)" != running ]; then
    return 1
  fi
  host="$(state_value host)"
  pid="$(state_value pid)"
  if [ "$host" != "$THIS_HOST" ]; then
    return 2
  fi
  case "$pid" in '' | *[!0-9]*) return 1 ;; esac
  if ! kill -0 "$pid" 2>/dev/null; then
    return 1
  fi
  # The number may belong to another program by now.
  if [ -r "/proc/$pid/cmdline" ] && ! tr '\\0' ' ' < "/proc/$pid/cmdline" | grep -q -F -- "$SCRIPT_NAME"; then
    return 1
  fi
  return 0
}

# Whether a run left something that can be continued. Toil keeps its job store
# when a run does not finish. A run that ended before the job store was made
# (Toil did not accept an input, for example) leaves nothing, and --continue
# would be refused.
can_continue() {
  [ -d "$JOB_STORE" ]
}

show_status() {
  local alive=0 outcome
  if [ ! -f "$STATE_FILE" ]; then
    if [ -d "$JOB_STORE" ]; then
      say 'No run is recorded for this folder, but one left its job store (.toil_jobstore).'
      say "Continue it with:  bash $SCRIPT_NAME --continue"
      say "or start over with:  bash $SCRIPT_NAME --fresh"
    else
      say 'No run has been started in this folder.'
    fi
    return 0
  fi
  recorded_run || alive=$?
  say "Run $(state_value run), started $(state_value started) on $(state_value host)"
  say "  Batch system:  $(state_value batch_system)   (Toil $(state_value toil_version))"
  say "  Results:       $(state_value results)"
  if [ "$(state_value state)" = finished ]; then
    outcome="$(state_value outcome)"
    case "$outcome" in
      succeeded)
        say "Finished: the workflow succeeded after $(elapsed "$(state_value started_epoch)" "$(state_value ended_epoch)") ($(state_value ended))."
        ;;
      stopped)
        say "Stopped after $(elapsed "$(state_value started_epoch)" "$(state_value ended_epoch)") ($(state_value ended))."
        if can_continue; then
          say "Continue it with:  bash $SCRIPT_NAME --continue"
        else
          say "It had kept nothing to continue. Start it again with:  bash $SCRIPT_NAME"
        fi
        ;;
      *)
        say "Finished: the workflow FAILED after $(elapsed "$(state_value started_epoch)" "$(state_value ended_epoch)") ($(state_value ended))."
        if can_continue; then
          say "toil-cwl-runner ended with status $(state_value exit_status). After fixing the cause, continue with:"
          say "  bash $SCRIPT_NAME --continue"
        else
          say "toil-cwl-runner ended with status $(state_value exit_status) and kept nothing to continue."
          say 'After fixing the cause, start the workflow again with:'
          say "  bash $SCRIPT_NAME"
        fi
        ;;
    esac
  elif [ "$alive" -eq 0 ]; then
    say "Running for $(elapsed "$(state_value started_epoch)" "$(date +%s)") (process $(state_value pid))."
    if [ "$(state_value batch_system)" = slurm ]; then
      say '  Its Slurm jobs:  squeue -u "$USER"     (their names start with toil_job_)'
    fi
  elif [ "$alive" -eq 2 ]; then
    say "It has not recorded an end. It was started on $(state_value host) and this is $THIS_HOST,"
    say 'so its process cannot be checked from here. Ask on that machine:'
    say "  bash $SCRIPT_NAME --status"
  elif can_continue; then
    say 'Not running: its process is gone and it recorded no end (it was killed, or the'
    say 'machine was restarted). What it had completed is kept. Continue it with:'
    say "  bash $SCRIPT_NAME --continue"
  else
    say 'Not running: its process is gone and it recorded no end (it was killed, or the'
    say 'machine was restarted). It had kept nothing to continue. Start it again with:'
    say "  bash $SCRIPT_NAME"
  fi
  if [ -f "$LEADER_LOG" ]; then
    say ''
    say "The end of $LEADER_LOG:"
    tail -n 15 "$LEADER_LOG" | sed 's/^/  /'
  fi
}

stop_run() {
  local alive=0 pid waited=0
  recorded_run || alive=$?
  if [ "$alive" -eq 2 ]; then
    echo "Error: the run was started on $(state_value host) and this is $THIS_HOST. Stop it there:" >&2
    echo "  bash $SCRIPT_NAME --stop" >&2
    exit 1
  fi
  if [ "$alive" -ne 0 ]; then
    say 'No run of this workflow is active in this folder.'
    return 0
  fi
  pid="$(state_value pid)"
  say "Stopping the run (process $pid). Toil ends the jobs it submitted first, which can"
  say 'take a minute ...'
  kill -TERM "$pid" 2>/dev/null || true
  while kill -0 "$pid" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
    if [ "$waited" -ge 300 ]; then
      echo 'Error: the run has not ended after 5 minutes. It may still be ending its jobs; see' >&2
      echo "  $LEADER_LOG" >&2
      echo 'To end it at once (jobs it submitted can then stay in the queue):' >&2
      echo "  kill -9 $pid $(state_value runner_pid)" >&2
      exit 1
    fi
  done
  if can_continue; then
    say 'The run has stopped. What it had completed is kept.'
  else
    say 'The run has stopped. It had kept nothing to continue.'
  fi
  if [ "$(state_value batch_system)" = slurm ]; then
    say 'Toil cancels the Slurm jobs it submitted as it stops. To see that none is left:'
    say '  squeue -u "$USER"     (their names start with toil_job_)'
  fi
  if can_continue; then
    say "Continue it with:  bash $SCRIPT_NAME --continue"
    say "or start over with:  bash $SCRIPT_NAME --fresh"
  else
    say "Start it again with:  bash $SCRIPT_NAME"
  fi
}

# ── The runtime folder ──

# Make sure the runtime folder exists and is this script's to write to.
claim_runtime_folder() {
  if [ -f "$NIBUILD_HOME/.nibuild-runtime" ]; then
    return 0
  fi
  if [ -e "$NIBUILD_HOME" ] && [ ! -d "$NIBUILD_HOME" ]; then
    echo "Error: $NIBUILD_HOME is not a folder. This script keeps Python, Toil and the tool" >&2
    echo 'images in a folder of that name. Name another one with NIBUILD_HOME.' >&2
    exit 1
  fi
  if [ -d "$NIBUILD_HOME" ] && [ -n "$(ls -A "$NIBUILD_HOME" 2>/dev/null)" ]; then
    echo "Error: the folder $NIBUILD_HOME exists and was not made by a niBuild workflow" >&2
    echo '(it has no .nibuild-runtime file), so nothing was written to it.' >&2
    echo 'This script keeps Python, Toil and the tool images in that folder. Name another' >&2
    echo 'folder for them and run this script again, for example:' >&2
    echo '  export NIBUILD_HOME="$HOME/niBuild-runtime"' >&2
    exit 1
  fi
  mkdir -p "$NIBUILD_HOME"
  cat > "$NIBUILD_HOME/README.txt" <<'README'
This folder was created by a niBuild workflow (its run_workflow.sh script).

It holds what niBuild workflows need in order to run. Every niBuild workflow of
this account uses it, so each of these is downloaded once:

  bin/             a "singularity" link, on systems that only have "apptainer"
  uv-<version>/    uv, the program that installs Python and Toil
  python/          the Python that Toil runs with
  cache/           the Python packages that were downloaded
  toil-<version>/  Toil, the program that runs the workflows
  images/          the container images of the tools (images.log lists them)

It is safe to delete while no workflow is running: a workflow puts back what it
needs on its next run. Downloading the images again can take a while. From the
folder of a workflow,

  bash run_workflow.sh --remove-runtime    deletes everything but the images
  bash run_workflow.sh --remove-images     deletes the images

To keep it somewhere else, move the whole folder and set NIBUILD_HOME to the new
place before running a workflow, for example in ~/.bashrc:

  export NIBUILD_HOME=/path/to/the/folder

The next run builds the Toil folder again in the new place (a Python
environment does not work after a move) and uses the images as they are.
The folder has to be on a filesystem that the compute nodes of the cluster see.
README
  printf '%s\\n' 'Created by a niBuild workflow (run_workflow.sh). See README.txt.' > "$NIBUILD_HOME/.nibuild-runtime"
  say "Created $NIBUILD_HOME: what niBuild workflows install, shared by all of them"
  say 'on this account (README.txt in it says more).'
}

announce() {
  say "niBuild runtime: installed $1 in $2"
}

# ── Locks, so that two workflows started together do not install the same thing twice ──

held_lock=""
partial_path=""

# True when the lock $1 was taken on this machine by a process that has ended.
lock_owner_is_gone() {
  local owner_pid owner_host
  owner_pid="$(cat "$1/pid" 2>/dev/null || true)"
  owner_host="$(cat "$1/host" 2>/dev/null || true)"
  if [ "$owner_host" != "$THIS_HOST" ]; then
    return 1
  fi
  case "$owner_pid" in '' | *[!0-9]*) return 1 ;; esac
  ! kill -0 "$owner_pid" 2>/dev/null
}

drop_lock() {
  rm -f "$1/pid" "$1/host"
  rmdir "$1" 2>/dev/null || true
}

# Take the lock $1, waiting up to $3 seconds for another workflow that is $2.
take_lock() {
  local lock="$1" waited=0
  while ! mkdir "$lock" 2>/dev/null; do
    if [ ! -d "$lock" ]; then
      echo "Error: could not write to $(dirname "$lock")." >&2
      exit 1
    fi
    if lock_owner_is_gone "$lock"; then
      drop_lock "$lock"
      continue
    fi
    if [ "$waited" -eq 0 ]; then
      say "Waiting for another niBuild workflow that is $2 ..."
    fi
    if [ "$waited" -ge "$3" ]; then
      echo "Error: still waiting after $(($3 / 60)) minutes for another niBuild workflow that is $2." >&2
      echo 'If no other workflow is being set up, delete this folder and run the script again:' >&2
      echo "  $lock" >&2
      exit 1
    fi
    sleep 5
    waited=$((waited + 5))
  done
  held_lock="$lock"
  printf '%s\\n' "$$" > "$lock/pid"
  printf '%s\\n' "$THIS_HOST" > "$lock/host"
}

release_lock() {
  if [ -n "$held_lock" ]; then
    drop_lock "$held_lock"
    held_lock=""
  fi
}

# True when a lock in the folder $1 is held by a workflow that is still at work.
folder_is_in_use() {
  local lock
  for lock in "$1"/.lock-*; do
    if [ ! -d "$lock" ]; then
      continue
    fi
    if lock_owner_is_gone "$lock"; then
      drop_lock "$lock"
    else
      return 0
    fi
  done
  return 1
}

cleanup() {
  if [ -n "$partial_path" ]; then
    rm -rf -- "$partial_path"
  fi
  release_lock
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Delete what this script installed: "runtime" (Python, uv, Toil) or "images".
remove_shared() {
  local what="$1" entry alive=0 locks_in
  if [ ! -d "$NIBUILD_HOME" ]; then
    say "Nothing to remove: $NIBUILD_HOME does not exist."
    return 0
  fi
  if [ ! -f "$NIBUILD_HOME/.nibuild-runtime" ]; then
    echo "Error: $NIBUILD_HOME has no .nibuild-runtime file, so it was not made by a" >&2
    echo 'niBuild workflow. Nothing was removed.' >&2
    exit 1
  fi
  recorded_run || alive=$?
  if [ "$alive" -ne 1 ]; then
    echo 'Error: a run of this workflow is active, or has not recorded an end. Nothing was removed.' >&2
    echo "  bash $SCRIPT_NAME --status" >&2
    exit 1
  fi
  if [ "$what" = images ]; then
    locks_in="$NIBUILD_HOME/images"
    set -- "$NIBUILD_HOME/images"
  else
    locks_in="$NIBUILD_HOME"
    set -- "$NIBUILD_HOME/bin" "$NIBUILD_HOME"/uv-* "$NIBUILD_HOME/python" "$NIBUILD_HOME/cache" "$NIBUILD_HOME"/toil-*
  fi
  if folder_is_in_use "$locks_in"; then
    echo "Error: another niBuild workflow is installing into $locks_in right now." >&2
    echo 'Nothing was removed. Try again when it is done.' >&2
    exit 1
  fi
  for entry in "$@"; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      rm -rf -- "$entry"
      say "Removed $entry"
    fi
  done
  if [ "$what" = images ] && [ "$IMAGE_DIR" != "$NIBUILD_HOME/images" ]; then
    say "CWL_SINGULARITY_CACHE names another image folder, $IMAGE_DIR."
    say 'This script does not delete it. Remove the files there yourself.'
  fi
  # The marker and the README go when nothing else is left.
  if [ -z "$(ls -A "$NIBUILD_HOME" | grep -v -x -e '.nibuild-runtime' -e 'README.txt' || true)" ]; then
    rm -f "$NIBUILD_HOME/.nibuild-runtime" "$NIBUILD_HOME/README.txt"
    rmdir "$NIBUILD_HOME" 2>/dev/null || true
    say "Removed $NIBUILD_HOME, which held nothing else."
  else
    say "Kept in $NIBUILD_HOME: $(ls -A "$NIBUILD_HOME" | grep -v -x -e '.nibuild-runtime' -e 'README.txt' | tr '\\n' ' ')"
  fi
}

# ── Downloads ──

# Download the address $1 to the file $2.
download() {
  if command -v curl >/dev/null 2>&1; then
    curl --fail --location --silent --show-error --retry 2 --output "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget --no-verbose --tries=3 --output-document="$2" "$1"
  else
    echo 'Neither curl nor wget is installed.' >&2
    return 1
  fi
}

# The SHA-256 of the file $1, or nothing on a system without a program for it.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$1" | sed 's/^.*= *//'
  fi
}

# ── Toil ──

# The version that the toil-cwl-runner at $1 reports. Fails when it does not start.
toil_version_of() {
  local reported
  reported="$("$1" --version 2>&1)" || return 1
  printf '%s\\n' "$reported" | tail -n 1
}

managed_toil_is_ready() {
  [ -f "$TOIL_ENV/.complete" ] && [ -x "$TOIL_ENV/bin/toil-cwl-runner" ] &&
    [ "$(toil_version_of "$TOIL_ENV/bin/toil-cwl-runner" || true)" = "$TOIL_VERSION" ]
}

python_is_new_enough() {
  "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (${TOIL_MIN_PYTHON.split('.').join(', ')}) else 1)' >/dev/null 2>&1
}

# A Python of this machine that Toil can be installed with, or nothing.
host_python() {
  local candidate
  for candidate in ${HOST_PYTHON_COMMANDS.join(' ')}; do
    if command -v "$candidate" >/dev/null 2>&1 && python_is_new_enough "$candidate"; then
      command -v "$candidate"
      return 0
    fi
  done
  return 1
}

UV=""

# Set UV to the uv release this script was written for, downloading it when it
# is not there yet. Returns 1, after saying why, when that is not possible.
get_uv() {
  local arch expected found dir archive url unpacked
  if [ -n "\${NIBUILD_UV:-}" ]; then
    if ! "$NIBUILD_UV" --version >/dev/null 2>&1; then
      echo "Error: NIBUILD_UV names $NIBUILD_UV, which does not run as uv." >&2
      exit 1
    fi
    UV="$NIBUILD_UV"
    return 0
  fi
  dir="$NIBUILD_HOME/uv-$UV_VERSION"
  if [ -x "$dir/uv" ] && "$dir/uv" --version >/dev/null 2>&1; then
    UV="$dir/uv"
    return 0
  fi
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64 | Linux-amd64)
      arch=x86_64
      expected="$UV_SHA256_X86_64"
      ;;
    Linux-aarch64 | Linux-arm64)
      arch=aarch64
      expected="$UV_SHA256_AARCH64"
      ;;
    *)
      echo "This script knows no uv build for $(uname -s) on $(uname -m)." >&2
      return 1
      ;;
  esac
  archive="uv-$arch-unknown-linux-musl.tar.gz"
  url="\${NIBUILD_UV_URL:-https://github.com/astral-sh/uv/releases/download/$UV_VERSION/$archive}"
  say "Downloading uv $UV_VERSION, which installs Python and Toil ..."
  partial_path="$dir/.partial-$$"
  rm -rf -- "$partial_path"
  if ! mkdir -p "$partial_path"; then
    echo "Could not write to $dir." >&2
    partial_path=""
    return 1
  fi
  if ! download "$url" "$partial_path/$archive"; then
    rm -rf -- "$partial_path"
    partial_path=""
    echo "Could not download uv $UV_VERSION" >&2
    echo "  from: $url" >&2
    echo "  to:   $dir" >&2
    echo 'This step needs internet access. On a cluster, run this script on a login node.' >&2
    echo 'NIBUILD_UV can name a uv that is already on this system, and NIBUILD_UV_URL' >&2
    echo 'another address for the same file.' >&2
    return 1
  fi
  found="$(sha256_of "$partial_path/$archive")"
  if [ "$found" != "$expected" ]; then
    rm -rf -- "$partial_path"
    partial_path=""
    echo "The file from $url" >&2
    echo "is not the uv $UV_VERSION that this script expects, so it was deleted and is not used." >&2
    echo "  SHA-256 expected: $expected" >&2
    echo "  SHA-256 found:    \${found:-not known: this system has no sha256sum, shasum or openssl}" >&2
    return 1
  fi
  unpacked=""
  if tar -xzf "$partial_path/$archive" -C "$partial_path"; then
    unpacked="$(find "$partial_path" -type f -name uv | head -n 1 || true)"
  fi
  if [ -z "$unpacked" ] || ! mv -f "$unpacked" "$dir/uv"; then
    rm -rf -- "$partial_path"
    partial_path=""
    echo "Could not unpack $archive into $dir." >&2
    return 1
  fi
  rm -rf -- "$partial_path"
  partial_path=""
  if ! "$dir/uv" --version >/dev/null 2>&1; then
    echo "The uv that was downloaded does not run on this system: $dir/uv" >&2
    return 1
  fi
  UV="$dir/uv"
  announce "uv $UV_VERSION" "$dir"
}

# Run uv so that everything it keeps stays in the runtime folder. It is started
# from that folder: settings files that happen to lie near the workflow are not
# meant for it.
run_uv() {
  (
    cd "$NIBUILD_HOME"
    export UV_PYTHON_INSTALL_DIR="$NIBUILD_HOME/python"
    export UV_PYTHON_BIN_DIR="$NIBUILD_HOME/python/bin"
    export UV_PYTHON_INSTALL_BIN=0
    export UV_CACHE_DIR="$NIBUILD_HOME/cache"
    "$UV" "$@"
  )
}

# Build the environment with a Python that uv installs. Returns 1, after saying
# why, when that Python cannot be had.
environment_with_uv() {
  if ! get_uv; then
    return 1
  fi
  if [ ! -f "$BUNDLE_DIR/toil-constraints.txt" ]; then
    echo "Error: toil-constraints.txt is missing from $BUNDLE_DIR." >&2
    echo 'It lists the versions that Toil is installed with. Unzip the crate again.' >&2
    exit 1
  fi
  say "Setting up Python $MANAGED_PYTHON in $NIBUILD_HOME/python ..."
  if ! run_uv venv --python "$MANAGED_PYTHON" --managed-python "$TOIL_ENV"; then
    rm -rf -- "$TOIL_ENV"
    echo "uv could not set up Python $MANAGED_PYTHON. It downloads a Python build" >&2
    echo '(python-build-standalone) from the internet into' >&2
    echo "  $NIBUILD_HOME/python" >&2
    echo 'so this step needs internet access. UV_PYTHON_INSTALL_MIRROR names another' >&2
    echo 'source for it. The lines above give the reason.' >&2
    return 1
  fi
  say "Installing Toil $TOIL_VERSION ..."
  if ! run_uv pip install --python "$TOIL_ENV/bin/python" --compile-bytecode \\
    --constraints "$BUNDLE_DIR/toil-constraints.txt" "toil[cwl]==$TOIL_VERSION"; then
    echo "Error: could not install Toil $TOIL_VERSION into $TOIL_ENV." >&2
    echo 'uv downloads Toil and what it needs from the Python Package Index' >&2
    echo '(https://pypi.org), so this step needs internet access. UV_DEFAULT_INDEX names' >&2
    echo 'another index. The lines above give the reason.' >&2
    exit 1
  fi
}

# Build the environment with the Python $1 of this machine.
environment_with_python() {
  say "Creating a Python environment with $1 ..."
  if ! "$1" -m venv "$TOIL_ENV"; then
    echo "Error: $1 could not create a Python environment in $TOIL_ENV" >&2
    echo '(python -m venv). Some systems need a package for that, such as python3-venv.' >&2
    exit 1
  fi
  say "Installing Toil $TOIL_VERSION ..."
  if ! "$TOIL_ENV/bin/python" -m pip install --disable-pip-version-check "toil[cwl]==$TOIL_VERSION"; then
    echo "Error: could not install Toil $TOIL_VERSION into $TOIL_ENV." >&2
    echo 'pip downloads Toil and what it needs from the Python Package Index' >&2
    echo '(https://pypi.org), so this step needs internet access. The lines above give' >&2
    echo 'the reason.' >&2
    exit 1
  fi
}

install_toil() {
  local python built_with reported
  claim_runtime_folder
  take_lock "$NIBUILD_HOME/.lock-toil-$TOIL_VERSION" "installing Toil $TOIL_VERSION" 1800
  if managed_toil_is_ready; then
    # Another workflow installed it while this one waited.
    release_lock
    return 0
  fi
  # A Python environment cannot be moved or repaired, so one that is not
  # complete is built again in its place.
  rm -rf -- "$TOIL_ENV"
  say "Toil $TOIL_VERSION is not installed yet. It is set up once, in $TOIL_ENV,"
  say 'and every niBuild workflow of this account then uses it. This takes a few minutes.'

  if [ -n "\${NIBUILD_PYTHON:-}" ]; then
    if ! python_is_new_enough "$NIBUILD_PYTHON"; then
      echo "Error: NIBUILD_PYTHON names $NIBUILD_PYTHON, which is not a Python $MIN_PYTHON or newer." >&2
      exit 1
    fi
    environment_with_python "$NIBUILD_PYTHON"
    built_with="$NIBUILD_PYTHON, named by NIBUILD_PYTHON"
  elif environment_with_uv; then
    built_with="Python $MANAGED_PYTHON in $NIBUILD_HOME/python"
  elif python="$(host_python)"; then
    echo "Warning: no Python could be installed for Toil, so $python of this system is used." >&2
    echo "The environment in $TOIL_ENV depends on that Python from now on: when it is removed" >&2
    echo 'or replaced (a system update, another module version), the environment stops' >&2
    echo 'working and this script builds it again.' >&2
    environment_with_python "$python"
    built_with="$python of this system"
  else
    echo "Error: there is no Python to run Toil $TOIL_VERSION with." >&2
    echo "One could not be installed (see above), and this system has no Python $MIN_PYTHON or" >&2
    echo 'newer on PATH. Run this script once where there is internet access (on a cluster:' >&2
    echo 'a login node), or load a newer Python first (module load python), or name one' >&2
    echo 'with NIBUILD_PYTHON.' >&2
    exit 1
  fi

  if ! reported="$(toil_version_of "$TOIL_ENV/bin/toil-cwl-runner")" || [ "$reported" != "$TOIL_VERSION" ]; then
    echo "Error: the Toil that was installed in $TOIL_ENV does not start as Toil $TOIL_VERSION." >&2
    echo 'It reported:' >&2
    "$TOIL_ENV/bin/toil-cwl-runner" --version 2>&1 | tail -n 5 | sed 's/^/  /' >&2 || true
    exit 1
  fi
  : > "$TOIL_ENV/.complete"
  release_lock
  announce "Toil $TOIL_VERSION ($built_with)" "$TOIL_ENV"
}

# A program of the Toil in use: the one beside toil-cwl-runner, or else the one on PATH.
runner_tool() {
  if [ -x "$TOIL_BIN/$1" ]; then
    printf '%s\\n' "$TOIL_BIN/$1"
  else
    command -v "$1" 2>/dev/null || true
  fi
}

# ── Images ──

image_dir_is_ready=0
downloaded_images=0

# Make sure the image $2 is in the image folder under the file name $1.
fetch() {
  local name="$1" image="$2" checksum
  if [ -f "$IMAGE_DIR/$name" ]; then
    return 0
  fi
  if [ "$image_dir_is_ready" -eq 0 ]; then
    if [ "$IMAGE_DIR" = "$NIBUILD_HOME/images" ]; then
      claim_runtime_folder
    fi
    mkdir -p "$IMAGE_DIR"
    image_dir_is_ready=1
  fi
  take_lock "$IMAGE_DIR/.lock-$name" "downloading $image" 14400
  if [ -f "$IMAGE_DIR/$name" ]; then
    # Another workflow downloaded it while this one waited.
    release_lock
    return 0
  fi
  say "Downloading $image ..."
  partial_path="$IMAGE_DIR/.partial-$$-$name"
  if ! singularity pull "$partial_path" "docker://$image"; then
    rm -f -- "$partial_path"
    partial_path=""
    release_lock
    echo "Error: could not download the image $image" >&2
    echo "  from: docker://$image" >&2
    echo "  to:   $IMAGE_DIR/$name" >&2
    echo 'This step needs internet access. The lines above give the reason. The usual ones' >&2
    echo 'on a cluster:' >&2
    echo '  - no internet access: run this script on a login node' >&2
    echo '  - not enough disk space: APPTAINER_CACHEDIR and APPTAINER_TMPDIR choose where' >&2
    echo '    downloads are kept and unpacked (SINGULARITY_CACHEDIR and SINGULARITY_TMPDIR' >&2
    echo '    on Singularity)' >&2
    exit 1
  fi
  mv -f "$partial_path" "$IMAGE_DIR/$name"
  partial_path=""
  checksum="$(sha256_of "$IMAGE_DIR/$name")"
  printf '%s\\t%s\\t%s\\t%s\\n' "$name" "$image" "\${checksum:-sha256 not known}" "$(date '+%Y-%m-%d %H:%M:%S %z')" >> "$IMAGE_DIR/images.log"
  release_lock
  downloaded_images=$((downloaded_images + 1))
}

# ── The run itself ──

runner_pid=""
stop_requested=0

request_stop() {
  if [ "$stop_requested" -eq 0 ]; then
    stop_requested=1
    say 'Stopping: Toil is told to end, and ends the jobs it submitted first ...'
    if [ -n "$runner_pid" ]; then
      kill -TERM "$runner_pid" 2>/dev/null || true
    fi
  fi
}

# Run the toil-cwl-runner command given as arguments, record how it went in the
# state file, and exit with its status.
lead() {
  local status=0 outcome fifo="" tee_pid="" waited=0 started_epoch ended_epoch took toil_program
  local state=()
  mkdir -p "$LOG_DIR"
  started_epoch="$(date +%s)"
  state=(
    "run=$RUN_ID"
    "pid=$$"
    "host=$THIS_HOST"
    "started=$(date '+%Y-%m-%d %H:%M:%S %z')"
    "started_epoch=$started_epoch"
    "batch_system=$BATCH_SYSTEM"
    "results=$RESULTS_DIR"
    "toil_version=$TOIL_VERSION"
    "detached=$DETACHED"
    "restarted=$RESTART"
    "log=$LEADER_LOG"
  )
  write_state "state=running" "\${state[@]}"

  if [ "$DETACHED" -eq 0 ]; then
    # In the foreground, what Toil reports goes to the terminal and to the log.
    fifo="$(mktemp -u "\${TMPDIR:-/tmp}/nibuild-leader.XXXXXX")"
    if mkfifo "$fifo" 2>/dev/null; then
      (
        trap '' INT TERM HUP
        exec tee -a "$LEADER_LOG" < "$fifo"
      ) &
      tee_pid=$!
      exec 3>&1 4>&2 > "$fifo" 2>&1
      rm -f "$fifo"
    else
      echo "Note: this run is not copied to $LEADER_LOG (no named pipe could be made)." >&2
    fi
  fi

  say "===== niBuild run $RUN_ID: started $(date '+%Y-%m-%d %H:%M:%S %z') on $THIS_HOST, batch system $BATCH_SYSTEM ====="
  if [ "$RESTART" -eq 1 ]; then
    say 'Continuing the previous run from its job store.'
  fi

  trap request_stop INT TERM HUP
  (
    trap '' HUP
    exec "$@"
  ) &
  runner_pid=$!
  write_state "state=running" "\${state[@]}" "runner_pid=$runner_pid"
  if [ "$stop_requested" -eq 1 ]; then
    kill -TERM "$runner_pid" 2>/dev/null || true
  fi
  # "wait" also returns when a signal arrives, so it is repeated until the
  # runner has ended.
  while :; do
    status=0
    wait "$runner_pid" || status=$?
    if ! kill -0 "$runner_pid" 2>/dev/null; then
      break
    fi
  done
  trap '' INT TERM HUP

  if [ "$status" -eq 0 ]; then
    outcome=succeeded
  elif [ "$stop_requested" -eq 1 ]; then
    outcome=stopped
  else
    outcome=failed
  fi
  ended_epoch="$(date +%s)"
  took="$(elapsed "$started_epoch" "$ended_epoch")"
  write_state "state=finished" "\${state[@]}" "runner_pid=$runner_pid" \\
    "ended=$(date '+%Y-%m-%d %H:%M:%S %z')" "ended_epoch=$ended_epoch" "exit_status=$status" "outcome=$outcome"

  say ''
  case "$outcome" in
    succeeded)
      # Toil removes its job store after a successful run. This catches what is left.
      if [ -d "$JOB_STORE" ]; then
        toil_program="$(dirname "$1")/toil"
        if [ ! -x "$toil_program" ]; then
          toil_program=toil
        fi
        "$toil_program" clean "$JOB_STORE" >/dev/null 2>&1 || true
      fi
      say "The workflow finished after $took."
      say "Results:  $RESULTS_DIR"
      ;;
    stopped)
      if can_continue; then
        say "The workflow was stopped after $took. What it had completed is kept."
        say "Continue it with:    bash $SCRIPT_NAME --continue"
        say "or start over with:  bash $SCRIPT_NAME --fresh"
      else
        say "The workflow was stopped after $took. It had kept nothing to continue."
        say "Start it again with:  bash $SCRIPT_NAME"
      fi
      ;;
    *)
      say "The workflow did not finish: toil-cwl-runner ended with status $status after $took."
      say "  What Toil reported:  $LEADER_LOG"
      if [ "$BATCH_SYSTEM" = slurm ]; then
        say "  Output of the jobs:  $STEP_LOG_DIR"
      fi
      if can_continue; then
        say 'What it had completed is kept. After fixing the cause, continue with:'
        say "  bash $SCRIPT_NAME --continue"
        say 'A continued run keeps the inputs it was started with. For changes to'
        say "$JOB_FILE or to the workflow to take effect, start over:"
        say "  bash $SCRIPT_NAME --fresh"
      else
        say 'Nothing of this run was kept to continue (there is no .toil_jobstore). After'
        say 'fixing the cause, start the workflow again with:'
        say "  bash $SCRIPT_NAME"
      fi
      ;;
  esac
  if [ -d "$WORK_DIR" ]; then
    find "$WORK_DIR" -depth -type d -empty -delete 2>/dev/null || true
  fi

  if [ -n "$tee_pid" ]; then
    # Give the copy to the log time to write its last lines.
    exec >&3 2>&4 3>&- 4>&-
    while kill -0 "$tee_pid" 2>/dev/null && [ "$waited" -lt 50 ]; do
      sleep 0.1 2>/dev/null || sleep 1
      waited=$((waited + 1))
    done
  fi
  exit "$status"
}

# Start the run in the background, as a second copy of this script that gets
# the toil-cwl-runner command as its arguments, and say where to find it.
launch_detached() {
  local launcher_pid waited=0 gone=0
  mkdir -p "$LOG_DIR"
  export NIBUILD_LEADER_RUN="$RUN_ID" NIBUILD_LEADER_RESULTS="$RESULTS_DIR"
  export NIBUILD_LEADER_BATCH_SYSTEM="$BATCH_SYSTEM" NIBUILD_LEADER_RESTART="$RESTART"
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup bash "$SCRIPT" "$@" < /dev/null >> "$LEADER_LOG" 2>&1 &
  else
    nohup bash "$SCRIPT" "$@" < /dev/null >> "$LEADER_LOG" 2>&1 &
  fi
  launcher_pid=$!
  unset NIBUILD_LEADER_RUN NIBUILD_LEADER_RESULTS NIBUILD_LEADER_BATCH_SYSTEM NIBUILD_LEADER_RESTART
  # The background run records itself in the state file as it starts.
  while [ "$(state_value run)" != "$RUN_ID" ]; do
    if ! kill -0 "$launcher_pid" 2>/dev/null; then
      gone=$((gone + 1))
    fi
    if [ "$gone" -ge 15 ] || [ "$waited" -ge 150 ]; then
      echo "Error: the run did not start in the background. The end of $LEADER_LOG:" >&2
      tail -n 20 "$LEADER_LOG" 2>/dev/null | sed 's/^/  /' >&2 || true
      exit 1
    fi
    sleep 0.2 2>/dev/null || sleep 1
    waited=$((waited + 1))
  done
  say ''
  say "The workflow is running in the background on $THIS_HOST (process $(state_value pid))."
  say 'It goes on after you log out.'
  say "  Results:   $RESULTS_DIR"
  say "  Log:       $LEADER_LOG"
  if [ "$BATCH_SYSTEM" = slurm ]; then
    say "  Job logs:  $STEP_LOG_DIR"
  fi
  say "  Status:    bash $SCRIPT_NAME --status"
  say "  Stop:      bash $SCRIPT_NAME --stop"
}

# A run in the background is this script started a second time (see
# launch_detached): everything is prepared, only the run is left to do.
if [ -n "\${NIBUILD_LEADER_RUN:-}" ]; then
  RUN_ID="$NIBUILD_LEADER_RUN"
  RESULTS_DIR="\${NIBUILD_LEADER_RESULTS:-}"
  BATCH_SYSTEM="\${NIBUILD_LEADER_BATCH_SYSTEM:-}"
  RESTART="\${NIBUILD_LEADER_RESTART:-0}"
  DETACHED=1
  unset NIBUILD_LEADER_RUN NIBUILD_LEADER_RESULTS NIBUILD_LEADER_BATCH_SYSTEM NIBUILD_LEADER_RESTART
  lead "$@"
fi

# ── 1. Arguments ──
action=run
restart_flag=""
local_run=0
detach=""
results_arg=""
remove_runtime=0
remove_images=0
toil_args=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help) action=help ;;
    --prepare) action=setup ;;
    --status) action=status ;;
    --stop) action=stop ;;
    --remove-runtime) remove_runtime=1 ;;
    --remove-images) remove_images=1 ;;
    --continue | --fresh)
      if [ -n "$restart_flag" ] && [ "$restart_flag" != "\${1#--}" ]; then
        echo 'Error: --continue and --fresh cannot be used together.' >&2
        exit 1
      fi
      restart_flag="\${1#--}"
      ;;
    --local) local_run=1 ;;
    --foreground) detach=0 ;;
    --detach) detach=1 ;;
    --outdir)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        echo "Error: $1 needs a folder, for example:  $1 /path/to/results" >&2
        exit 1
      fi
      results_arg="$2"
      shift
      ;;
    --outdir=*)
      results_arg="\${1#*=}"
      if [ -z "$results_arg" ]; then
        echo "Error: \${1%%=*} needs a folder, for example:  \${1%%=*} /path/to/results" >&2
        exit 1
      fi
      ;;
    --)
      shift
      toil_args+=("$@")
      break
      ;;
    *) toil_args+=("$1") ;;
  esac
  shift
done

case "$action" in
  help)
    usage
    exit 0
    ;;
  status)
    show_status
    exit 0
    ;;
  stop)
    stop_run
    exit 0
    ;;
esac
if [ "$remove_runtime" -eq 1 ] || [ "$remove_images" -eq 1 ]; then
  if [ "$remove_runtime" -eq 1 ]; then
    remove_shared runtime
  fi
  if [ "$remove_images" -eq 1 ]; then
    remove_shared images
  fi
  exit 0
fi

for needed in "$WORKFLOW" "$JOB_FILE"; do
  if [ ! -f "$needed" ]; then
    echo "Error: $needed is missing from $BUNDLE_DIR. Unzip the crate again." >&2
    exit 1
  fi
done

# What a run does about the previous one is settled before anything is set up.
RESTART=0
restart_mode=""
if [ "$action" = run ]; then
  alive=0
  recorded_run || alive=$?
  if [ "$alive" -eq 0 ]; then
    echo "Error: this workflow is already running here (process $(state_value pid), started $(state_value started))." >&2
    echo "  Watch it:  bash $SCRIPT_NAME --status" >&2
    echo "  Stop it:   bash $SCRIPT_NAME --stop" >&2
    exit 1
  elif [ "$alive" -eq 2 ]; then
    echo "Error: a run of this workflow was started on $(state_value host) ($(state_value started))" >&2
    echo "and has not recorded an end. This is $THIS_HOST, so it cannot be checked from here." >&2
    echo 'Ask on that machine:' >&2
    echo "  bash $SCRIPT_NAME --status" >&2
    echo 'If that run is gone for certain (the machine was restarted, for example), delete' >&2
    echo "$STATE_FILE and run this script again." >&2
    exit 1
  fi

  restart_mode="$restart_flag"
  if [ -d "$JOB_STORE" ]; then
    if [ -z "$restart_mode" ]; then
      case "$ON_UNFINISHED_RUN" in
        continue)
          restart_mode=continue
          say 'The previous run did not finish. It is continued, as set for this workflow in'
          say 'niBuild (--fresh starts over).'
          ;;
        fresh)
          restart_mode=fresh
          say 'The previous run did not finish. It is discarded and the workflow starts over,'
          say 'as set for this workflow in niBuild (--continue continues it).'
          ;;
        *)
          say 'The previous run of this workflow did not finish. What it had completed is kept'
          say 'in .toil_jobstore, so it can be continued. Say which you want:'
          say ''
          say "  bash $SCRIPT_NAME --continue"
          say '      Continue that run: the steps that finished are not run again. It keeps the'
          say '      inputs it was started with.'
          say "  bash $SCRIPT_NAME --fresh"
          say '      Discard it and start over. This is what makes changes to'
          say "      $JOB_FILE or to the workflow take effect."
          say ''
          say 'Nothing was started.'
          exit 1
          ;;
      esac
    fi
  elif [ "$restart_mode" = continue ]; then
    echo 'Error: there is nothing to continue: no run in this folder was left unfinished' >&2
    echo '(there is no .toil_jobstore). Start the workflow with:' >&2
    echo "  bash $SCRIPT_NAME" >&2
    exit 1
  else
    # --fresh with nothing to discard is an ordinary new run.
    restart_mode=""
  fi
fi

# ── 2. Site setup ──
${setupSection}

# What depends on the setup above: the Toil options, the batch system and the
# results folder of this run.
toil_options=()
BATCH_SYSTEM=slurm
RESULTS_DIR=""

# The batch system that the last --batchSystem among the arguments names, or nothing.
batch_system_in() {
  local word previous="" named=""
  for word in "$@"; do
    if [ "$previous" = "--batchSystem" ]; then
      named="$word"
    fi
    case "$word" in
      --batchSystem=*) named="\${word#--batchSystem=}" ;;
    esac
    previous="$word"
  done
  printf '%s' "$named"
}

if [ "$action" = run ]; then
${toilOptions}  # The batch system: Slurm, unless something names another one. The command
  # line decides before the options set in niBuild, and a continued run stays on
  # the batch system it was started on.
  named="$(batch_system_in \${toil_options[@]+"\${toil_options[@]}"})"
  if [ -n "$named" ]; then
    BATCH_SYSTEM="$named"
  fi
  if [ "$restart_mode" = continue ] && [ -n "$(state_value batch_system)" ]; then
    BATCH_SYSTEM="$(state_value batch_system)"
  fi
  if [ "$local_run" -eq 1 ]; then
    BATCH_SYSTEM=single_machine
  fi
  named="$(batch_system_in \${toil_args[@]+"\${toil_args[@]}"})"
  if [ -n "$named" ]; then
    BATCH_SYSTEM="$named"
  fi
  if [ "$BATCH_SYSTEM" = slurm ] && ! command -v sbatch >/dev/null 2>&1; then
    echo 'Error: this workflow runs its steps as Slurm jobs, and the "sbatch" command was' >&2
    echo 'not found. Run this script on a login node of a Slurm cluster. To run the' >&2
    echo 'workflow on this machine alone, without a scheduler:' >&2
    echo "  bash $SCRIPT_NAME --local" >&2
    exit 1
  fi

  # The results folder: the command line, then NIBUILD_RESULTS_DIR, then (for a
  # continued run) the folder of the run it continues, then the one set in niBuild.
  if [ -n "$results_arg" ]; then
    RESULTS_DIR="$results_arg"
  elif [ -n "\${NIBUILD_RESULTS_DIR:-}" ]; then
    RESULTS_DIR="$NIBUILD_RESULTS_DIR"
  elif [ "$restart_mode" = continue ] && [ -n "$(state_value results)" ]; then
    RESULTS_DIR="$(state_value results)"
  elif ! RESULTS_DIR="$(printf '%s' ${sections.resultsDir})" || [ -z "$RESULTS_DIR" ]; then
    echo ${shQuote(`Error: the results folder set for this workflow could not be worked out: ${resultsAsTyped}`)} >&2
    echo 'Set the variable it names, or name a folder with --outdir DIR.' >&2
    exit 1
  fi
  case "$RESULTS_DIR" in
    "~") RESULTS_DIR="$HOME" ;;
    "~/"*) RESULTS_DIR="$HOME/\${RESULTS_DIR#??}" ;;
  esac
  case "$RESULTS_DIR" in
    /*) ;;
    *) RESULTS_DIR="$BUNDLE_DIR/$RESULTS_DIR" ;;
  esac
fi

# ── 3. Container runtime ──
# The runner only calls a command named "singularity" and finds out by itself
# when that is Apptainer.
if ! command -v singularity >/dev/null 2>&1; then
  if command -v apptainer >/dev/null 2>&1; then
    apptainer_program="$(command -v apptainer)"
    if [ "$(readlink "$NIBUILD_HOME/bin/singularity" 2>/dev/null || true)" != "$apptainer_program" ]; then
      claim_runtime_folder
      mkdir -p "$NIBUILD_HOME/bin"
      ln -sfn "$apptainer_program" "$NIBUILD_HOME/bin/singularity"
      announce 'a "singularity" link to apptainer' "$NIBUILD_HOME/bin"
    fi
    export PATH="$NIBUILD_HOME/bin:$PATH"
  else
    echo 'Error: neither "singularity" nor "apptainer" was found.' >&2
    echo 'The tools of this workflow run in containers, which needs one of the two. On a' >&2
    echo 'cluster it is usually loaded with a module, for example:' >&2
    echo '  module load apptainer        (or: module load singularity)' >&2
    echo 'Run that before this script, or add it to the setup commands in the Execution' >&2
    echo 'tab of niBuild and export the workflow again.' >&2
    exit 1
  fi
fi

# ── 4. Toil ──
# A toil-cwl-runner that is already there is used when it is the tested
# release. Otherwise Toil comes from the runtime folder, where it is installed
# on the first run.
TOIL_BIN=""
toil_on_path="$(command -v toil-cwl-runner 2>/dev/null || true)"
if [ -n "$toil_on_path" ] && [ "$(toil_version_of "$toil_on_path" || true)" = "$TOIL_VERSION" ]; then
  TOIL_BIN="$(dirname "$toil_on_path")"
else
  # Nothing outside the environment may reach its Python: not PYTHONPATH, and
  # not the packages in ~/.local.
  unset PYTHONPATH PYTHONHOME
  export PYTHONNOUSERSITE=1
  if ! managed_toil_is_ready; then
    install_toil
  fi
  export PATH="$TOIL_ENV/bin:$PATH"
  TOIL_BIN="$TOIL_ENV/bin"
fi

# ── 5. Images ──
# The image of each tool, as a file in the image folder. The runner looks there
# under exactly these names and downloads nothing itself when it finds them.
${fetchLines}

if grep -rqs "InlineJavascriptRequirement" "$BUNDLE_DIR/workflows" "$BUNDLE_DIR/cwl"; then
  fetch ${shQuote(JAVASCRIPT_IMAGE.file)} ${shQuote(JAVASCRIPT_IMAGE.image)}
fi

if [ -d "$IMAGE_DIR" ]; then
  export CWL_SINGULARITY_CACHE="$IMAGE_DIR"
fi
if [ "$downloaded_images" -gt 0 ]; then
  say "niBuild runtime: downloaded $downloaded_images tool image(s) to $IMAGE_DIR"
fi

# ── 6. A check by the runner: of the workflow, and of the inputs of a new run ──
# What cwltool reported ($1), for an error message: without its progress lines,
# and no more than the last 40 lines of the rest.
runner_report() {
  local report
  report="$(printf '%s\\n' "$1" | grep -v '^INFO ' || true)"
  if [ -z "$report" ]; then
    report="$1"
  fi
  printf '%s\\n' "$report" | tail -n 40 | sed 's/^/  /'
}

cwltool_program="$(runner_tool cwltool)"
if [ -n "$cwltool_program" ]; then
  if ! validation="$("$cwltool_program" --disable-color --validate "$WORKFLOW" 2>&1)"; then
    echo "Error: the workflow did not pass the check of the runner (cwltool --validate $WORKFLOW):" >&2
    runner_report "$validation" >&2
    exit 1
  fi
  # A new run has its inputs checked as well, so that an input that was left
  # unset is named here, before anything is started. A continued run is not
  # checked: it keeps the inputs it was started with.
  if [ "$action" = run ] && [ "$restart_mode" != continue ]; then
    # For a check with inputs cwltool makes an empty folder. It is put where it
    # can be removed again.
    check_options=()
    check_dir="$(mktemp -d "\${TMPDIR:-/tmp}/nibuild-check.XXXXXX" 2>/dev/null)" || check_dir=""
    if [ -n "$check_dir" ]; then
      check_options=(--tmp-outdir-prefix "$check_dir/")
    fi
    inputs_accepted=1
    validation="$("$cwltool_program" --disable-color \${check_options[@]+"\${check_options[@]}"} --validate "$WORKFLOW" "$JOB_FILE" 2>&1)" || inputs_accepted=0
    if [ -n "$check_dir" ]; then
      find "$check_dir" -depth -type d -empty -delete 2>/dev/null || true
    fi
    if [ "$inputs_accepted" -eq 0 ]; then
      echo "Error: the runner does not accept the inputs in $JOB_FILE" >&2
      echo "(cwltool --validate $WORKFLOW $JOB_FILE):" >&2
      runner_report "$validation" >&2
      echo 'The runner names the first problem it finds. Set every input that the workflow' >&2
      echo "requires in $JOB_FILE, then run this script again." >&2
      if [ -f "$BUNDLE_DIR/resolve_bids.py" ]; then
        echo 'Inputs from a BIDS dataset are filled in by resolve_bids.py: see README.md.' >&2
      fi
      echo 'Nothing was started.' >&2
      exit 1
    fi
  fi
else
  say 'Note: cwltool was not found beside toil-cwl-runner, so the workflow is not checked before it runs.'
fi

# ── 7. Setup only ──
if [ "$action" = setup ]; then
  say 'Everything is in place:'
  say "  Toil $TOIL_VERSION:   $TOIL_BIN"
  say "  tool images:  $IMAGE_DIR"
  say "Start the workflow with:  bash $SCRIPT_NAME"
  exit 0
fi

# ── 8. The state of this run ──
if [ "$restart_mode" = fresh ]; then
  say 'Discarding what the previous run left behind ...'
  "$(runner_tool toil)" clean "$JOB_STORE" >/dev/null 2>&1 || rm -rf -- "$JOB_STORE"
elif [ "$restart_mode" = continue ]; then
  RESTART=1
fi

if ! mkdir -p "$RESULTS_DIR"; then
  echo "Error: could not create the results folder $RESULTS_DIR" >&2
  exit 1
fi
if [ "$RESTART" -eq 0 ] && [ -n "$(ls -A "$RESULTS_DIR" 2>/dev/null)" ]; then
  echo "Warning: the results folder already holds files: $RESULTS_DIR" >&2
  echo 'This run writes its results there as well. --outdir DIR names another folder.' >&2
fi
mkdir -p "$WORK_DIR" "$LOG_DIR"

${slurmExports}# ── 9. Launch ──
# Toil takes the last value given for an option, so the order below decides who
# wins: the defaults of this script, then the options set in niBuild, then what
# this script has to decide itself, then the command line.
command=("$TOIL_BIN/toil-cwl-runner" --singularity)
if [ "$BATCH_SYSTEM" = slurm ]; then
  # The output of each Slurm job, and a limit on what Toil runs on the login
  # node itself (by default as many of its own small jobs as there are cores).
  mkdir -p "$STEP_LOG_DIR"
  command+=(--batchLogsDir "$STEP_LOG_DIR" --maxLocalJobs 4)
fi
command+=(--workDir "$WORK_DIR")
command+=(\${toil_options[@]+"\${toil_options[@]}"})
command+=(--batchSystem "$BATCH_SYSTEM" --outdir "$RESULTS_DIR" --jobStore "$JOB_STORE")
if [ "$RESTART" -eq 1 ]; then
  command+=(--restart)
fi
command+=(\${toil_args[@]+"\${toil_args[@]}"})
command+=("$WORKFLOW" "$JOB_FILE")

RUN_ID="$(date '+%Y%m%d-%H%M%S')-$$"
if [ -z "$detach" ]; then
  # A run on a scheduler takes hours and needs no terminal. A run on this
  # machine alone is watched.
  if [ "$BATCH_SYSTEM" = single_machine ]; then
    detach=0
  else
    detach=1
  fi
fi
DETACHED="$detach"

if [ "$DETACHED" -eq 1 ]; then
  launch_detached "\${command[@]}"
  exit 0
fi
# ── 10. The end of the run is recorded by lead, which exits with Toil's status ──
lead "\${command[@]}"
`;
};

/* ====================================================================
 *  Markdown helpers
 * ==================================================================== */

/** Text as inline code. The fence is longer than any run of backticks in the text. */
export function code(text) {
    const value = String(text);
    const longest = Math.max(0, ...(value.match(/`+/g) || []).map((run) => run.length));
    const fence = '`'.repeat(longest + 1);
    const pad = value.startsWith('`') || value.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${value}${pad}${fence}`;
}

/* ====================================================================
 *  README template
 * ==================================================================== */

/** A CWL type as a word for the README: File, File[], Directory, etc. */
const typeLabel = (cwlType) => {
    if (typeof cwlType === 'string') return cwlType;
    if (Array.isArray(cwlType)) {
        const nonNull = cwlType.filter((t) => t !== 'null');
        const inner = nonNull.length === 1 ? typeLabel(nonNull[0]) : cwlType.join('|');
        return cwlType.includes('null') ? `${inner}, optional` : inner;
    }
    if (typeof cwlType === 'object' && cwlType?.type === 'array') return `${typeLabel(cwlType.items)}[]`;
    return String(cwlType);
};

/**
 * Render the crate's file list as a Markdown tree.
 *
 * `files` is every path in the zip (folders end in `/`; `README.md` is added
 * by the caller). `notes` maps a path to the note that goes beside it.
 * Top-level entries are shown in a fixed order; unknown ones go last.
 */
const crateTree = (files, notes) => {
    // Sort files into a tree of { children: Map<name, node>, note? }.
    const root = { children: new Map() };
    for (const p of files) {
        const isDir = p.endsWith('/');
        const parts = p.replace(/\/$/, '').split('/');
        let node = root;
        for (let i = 0; i < parts.length; i++) {
            const name = parts[i];
            if (!node.children.has(name)) node.children.set(name, { children: new Map() });
            node = node.children.get(name);
            if (i === parts.length - 1) {
                node.isDir = isDir;
                node.note = notes[p] || notes[name] || '';
            }
        }
    }

    // The order of top-level entries: known first, then unknown.
    const TOP_ORDER = [
        'README.md',
        'run_workflow.sh',
        'workflows/',
        'cwl/',
        'data/',
        'resolve_bids.py',
        'bids_query.json',
        'bids_manifest.json',
        'bids_queries/',
        'toil-constraints.txt',
        'workflow_summary.md',
        'nibuild_workspace.json',
        'nibuild-workflow.json',
        'ro-crate-metadata.json',
    ];
    const sortEntries = (entries, isTop) => {
        if (!isTop) return entries.sort((a, b) => a[0].localeCompare(b[0]));
        const order = new Map(TOP_ORDER.map((name, i) => [name.replace(/\/$/, ''), i]));
        return entries.sort((a, b) => {
            const oa = order.get(a[0]) ?? 999;
            const ob = order.get(b[0]) ?? 999;
            return oa !== ob ? oa - ob : a[0].localeCompare(b[0]);
        });
    };

    const lines = [];
    const render = (node, prefix, isTop) => {
        const entries = sortEntries([...node.children.entries()], isTop);
        entries.forEach(([name, child], i) => {
            const isLast = i === entries.length - 1;
            const connector = isLast ? '└── ' : '├── ';
            const display = child.children.size > 0 || child.isDir ? name + '/' : name;
            const pad = child.note
                ? new Array(Math.max(1, 30 - prefix.length - connector.length - display.length)).fill(' ').join('')
                : '';
            lines.push(`${prefix}${connector}${display}${pad}${child.note ? ' ' + child.note : ''}`);
            if (child.children.size > 0) {
                render(child, prefix + (isLast ? '    ' : '│   '), false);
            }
        });
    };
    render(root, '', true);
    return lines;
};

/**
 * README.md of the crate. `runtimeInputs` feeds the script (kept as is).
 * `options` carries the facts for each section — see the plan.
 */
export const generateReadme = (
    safeWorkflowName,
    runtimeInputs,
    dockerImages,
    {
        hasBIDS = false,
        execution = null,
        files = [],
        fileInputs = [],
        placeholders = [],
        stagedInputs = [],
        outputs = null,
        namingExample = null,
        bidsDatasets = null,
        usesJavascript = false,
        templateAttribution = null,
    } = {},
) => {
    const { resultsDirText, onUnfinishedRun } = runScriptSections(execution);
    const jobFile = `workflows/${safeWorkflowName}_job.yml`;

    /* ── File tree ──────────────────────────────────────────────────── */
    const treeNotes = {
        'README.md': 'this file',
        'run_workflow.sh': 'prepares and runs the workflow',
        [`workflows/${safeWorkflowName}.cwl`]: 'the workflow: its steps and how they are connected',
        [jobFile]: 'the inputs and parameters of a run (the file you edit)',
        cwl: 'the definition of each tool the workflow uses',
        data: 'files that came with the workflow; your own can go here too',
        'toil-constraints.txt': 'the versions that Toil is installed with',
        'workflow_summary.md': 'the steps, their images and resources, and the settings of the run',
        'nibuild_workspace.json': 'the workflow as niBuild edits it',
        'nibuild-workflow.json': 'the workflow revision (agents)',
        'ro-crate-metadata.json': 'a description of this folder as a Workflow RO-Crate',
        'resolve_bids.py': 'finds BIDS files and writes their paths into the job file',
        'bids_query.json': 'what to look for in the dataset',
        'bids_manifest.json': 'what to look for in each dataset',
    };
    const treeLines = files.length > 0 ? crateTree(files, treeNotes) : [];
    const treeBlock =
        treeLines.length > 0
            ? `\`\`\`text
my_workflow/
${treeLines.join('\n')}
\`\`\`

To change the workflow, upload the crate to niBuild, edit it there and export it again.

A run adds:

| Added | What it is |
|---|---|
| \`results/\` | The results (see [Results](#results)) |
| \`logs/leader.log\` | What Toil reported. Every run adds to it |
| \`logs/steps/\` | The output of each Slurm job |
| \`.toil_jobstore/\` | What an unfinished run has completed. A run that succeeds removes it |
| \`.toil_work/\` | Working files of the steps |
| \`.nibuild_run\` | A note on the last run: when and where it started, and how it ended |

\`ls -a\` shows the last three. Python, Toil and the tool images are kept outside this folder
(see [What the first run installs](#what-the-first-run-installs)).`
            : '';

    /* ── Inputs ─────────────────────────────────────────────────────── */
    const inputParts = [];

    const namingSentence =
        namingExample && Object.keys(outputs || {}).length > 1
            ? `An input is named after its step:\n${code(namingExample.input)} is the input ${code(namingExample.port)} of the step ${code(namingExample.step)}. Go through these before the first run:\n`
            : 'Go through these before the first run:\n';

    if (fileInputs.length > 0) {
        inputParts.push(
            `**Files to give.** The workflow requires them:\n\n` +
                fileInputs
                    .map(({ name, type, isArray }) => `- ${code(name)} (${isArray ? type + '[]' : type})`)
                    .join('\n'),
        );
        if (fileInputs.some((f) => f.isArray)) {
            inputParts.push('\nAn empty list `[]` passes the check, so look at the lists yourself.');
        }
    }
    if (placeholders.length > 0) {
        inputParts.push(
            `**Placeholders to replace.** Their tools require these parameters and no value was set in\nniBuild, so the file holds a placeholder for each:\n\n` +
                placeholders.map(({ name, value }) => `- ${code(name)}: ${code(value)}`).join('\n') +
                '\n\nThe runner takes a placeholder as it takes any value, so a run does not stop for one. Tools\noften name their result files after a parameter like these, and steps that are left at the\nsame placeholder write files of the same name.',
        );
    }

    // Optional file inputs: those in runtimeInputs with nullable type.
    const optionalFileInputs = runtimeInputs.filter((r) => r.nullable);
    if (optionalFileInputs.length > 0) {
        inputParts.push(
            `**Optional files.** \`null\` means that no file is given:\n\n` +
                optionalFileInputs
                    .map(({ name, type, isArray }) => `- ${code(name)} (${isArray ? type + '[]' : type})`)
                    .join('\n'),
        );
    }

    if (stagedInputs.length > 0) {
        inputParts.push(
            `**Already set.** These files came with this folder:\n\n` +
                stagedInputs.map(({ name, path }) => `- ${code(name)}: ${code(path)}`).join('\n'),
        );
    }

    const nothingLeft =
        fileInputs.length === 0 &&
        placeholders.length === 0 &&
        optionalFileInputs.length === 0 &&
        stagedInputs.length === 0;

    const inputGroupsMd = nothingLeft
        ? 'Nothing is left to set: every input of this workflow has its value.'
        : inputParts.join('\n\n');

    const fileYamlGuide =
        !nothingLeft && (fileInputs.length > 0 || optionalFileInputs.length > 0)
            ? `\nThe other lines are the parameters of the tools: a value that was set in niBuild, a tool's
own default (marked \`# tool default\`), or \`null\` for an option that is not in use.

A file is given by its path:

\`\`\`yaml
${fileInputs[0]?.name || optionalFileInputs[0]?.name || 'input_name'}:
  class: File
  path: /full/path/to/the/file
\`\`\`

Give a full path, or a path from the folder \`workflows/\` (a file in \`data/\` is
\`../data/<its name>\`). The compute nodes of the cluster have to be able to read it.

Before a run starts, the script has the runner check the inputs. When a file that the
workflow requires is still \`null\`, it says so and starts nothing.`
            : nothingLeft
              ? ''
              : `\nThe other lines are the parameters of the tools: a value that was set in niBuild, a tool's
own default (marked \`# tool default\`), or \`null\` for an option that is not in use.`;

    /* ── BIDS ───────────────────────────────────────────────────────── */
    let bidsSection = '';
    if (hasBIDS) {
        if (bidsDatasets && bidsDatasets.length > 1) {
            const datasetLines = bidsDatasets
                .map(
                    ({ slot, name }) =>
                        `  --bids-dir ${slot}=/full/path/to/${name ? name.replace(/\s+/g, '_') : slot} \\`,
                )
                .join('\n');
            bidsSection = `### Inputs from a BIDS dataset

This workflow takes inputs from ${bidsDatasets.length} BIDS datasets. \`resolve_bids.py\` finds the files in your
datasets that \`bids_manifest.json\` asks for and writes their paths into the job file. The
parameters that are already in the job file stay as they are. It needs Python 3.6 or newer
and nothing else.

\`\`\`bash
python3 resolve_bids.py \\
${datasetLines}
  --query bids_manifest.json \\
  --job ${jobFile}
bash run_workflow.sh
\`\`\`

Give each dataset as a full path. To choose the files yourself, edit \`${jobFile}\` by hand.
`;
        } else {
            bidsSection = `### Inputs from a BIDS dataset

This workflow takes inputs from a BIDS dataset. \`resolve_bids.py\` finds the files in your
dataset that \`bids_query.json\` asks for and writes their paths into the job file. The
parameters that are already in the job file stay as they are. It needs Python 3.6 or newer
and nothing else.

\`\`\`bash
python3 resolve_bids.py \\
  --bids-dir /full/path/to/your/bids/dataset \\
  --query bids_query.json \\
  --job ${jobFile}
bash run_workflow.sh
\`\`\`

Give the dataset as a full path. To choose the files yourself, edit \`${jobFile}\` by hand.
`;
        }
    }

    /* ── Results / outputs ──────────────────────────────────────────── */
    const resultsFolder = `Results are written to ${code(resultsDirText)}${resultsDirText.startsWith('/') || /^[~$]/.test(resultsDirText) ? '' : ' in this folder'}. \`bash run_workflow.sh --outdir DIR\` names another folder for one\nrun, and the environment variable \`NIBUILD_RESULTS_DIR\` does the same.`;

    let outputsMd = '';
    if (outputs && Object.keys(outputs).length > 0) {
        const rows = Object.entries(outputs).map(([name, def]) => {
            const kind = typeLabel(def.type);
            // The step is the first part of the output's outputSource.
            const source = typeof def.outputSource === 'string' ? def.outputSource : '';
            const step = source.split('/')[0] || '';
            return `| ${code(name)} | ${kind} | ${code(step)} |`;
        });
        outputsMd = `\nThe workflow keeps these outputs:

| Output | Kind | Step |
|---|---|---|
${rows.join('\n')}

An optional output is kept when its step wrote it, which depends on the parameters of the
step. \`File[]\` is a list of files.

The files are put side by side in the results folder, under the names their tools gave them.
When two have the same name, the second gets \`_2\` at its end. What a step wrote besides
these outputs is not kept.

When the run ends, the runner prints a description of the outputs as JSON: each output by its
name, with the path of its file. It is near the end of \`logs/leader.log\`.

Which outputs a workflow keeps is chosen in niBuild, on its Output node, where any output of
any step can be picked. A workflow without an Output node keeps every output of its last steps.`;
    } else if (outputs && Object.keys(outputs).length === 0) {
        outputsMd = `\nThis workflow keeps no outputs: nothing is picked on its Output node, so a run leaves the\nresults folder empty. Pick outputs on the Output node in niBuild and export the workflow again.`;
    }

    /* ── Unfinished-run sentence ────────────────────────────────────── */
    const unfinishedExtra = {
        ask: '\nAfter an unfinished run, a plain `bash run_workflow.sh` starts nothing and asks which of the two you want.',
        continue:
            '\nThis workflow was set in niBuild to continue: after an unfinished run, a plain `bash run_workflow.sh` does what `--continue` does.',
        fresh: '\nThis workflow was set in niBuild to start over: after an unfinished run, a plain `bash run_workflow.sh` does what `--fresh` does.',
    };

    /* ── Tool images ────────────────────────────────────────────────── */
    const imageListMd = dockerImages.length > 0 ? dockerImages.map((img) => `- ${code(img)}`).join('\n') : '- *(none)*';
    const jsSentence = usesJavascript
        ? `\nThis workflow also uses JavaScript expressions. On a machine without Node.js the runner\nevaluates them in the image ${code(JAVASCRIPT_IMAGE.image)}, which the script downloads with the others.`
        : '';

    /* ── Apptainer cache ────────────────────────────────────────────── */
    const apptainerCache = `- **Apptainer's own cache.** While it downloads an image, Apptainer keeps the layers and a
  copy of the result in a cache of its own: \`~/.apptainer/cache\`, or the folder that
  \`APPTAINER_CACHEDIR\` names (\`~/.singularity/cache\` and \`SINGULARITY_CACHEDIR\` on
  Singularity). It can take about twice the space of the images.
  \`apptainer cache clean\` empties it. The workflow does not need it once the images are
  in \`~/niBuild/images\`.`;

    /* ── Reference templates ────────────────────────────────────────── */
    let templateSection = '';
    if (templateAttribution && templateAttribution.templates.length > 0) {
        const tplLines = templateAttribution.templates.map((tpl) => {
            let line = `- ${code(tpl.filename)}: ${tpl.label}`;
            if (tpl.licenseCaution) line += ` — **${tpl.licenseCaution}**`;
            return line;
        });
        templateSection = `## Reference templates

This crate holds reference files ("templates") in \`data/\`. See
\`workflow_summary.md\` for the version, checksum, license and references of each.

${tplLines.join('\n')}
${templateAttribution.cautions.length > 0 ? '\n' + templateAttribution.cautions.map((c) => `> ${c}`).join('\n') + '\n' : ''}
Cite TemplateFlow when using these files:
${templateAttribution.citation}

`;
    }

    /* ── Assemble ───────────────────────────────────────────────────── */
    return `# niBuild workflow: ${safeWorkflowName}

This folder holds a workflow built with [niBuild](https://github.com/KunaalAgarwal/niBuild),
written in the Common Workflow Language (CWL), together with a script that runs it on a
Slurm cluster.

## Run it

\`\`\`bash
unzip ${safeWorkflowName}.crate.zip -d my_workflow && cd my_workflow
# edit ${jobFile}
bash run_workflow.sh
\`\`\`

Run it on a login node of the cluster. The first run prepares what is missing, starts the
workflow in the background, prints where its log is, and returns. You can log out: the
workflow goes on, and each of its steps runs as a Slurm job of its own. Later runs find
everything in place and need no internet access.

You need \`bash\`, \`curl\` or \`wget\`, and Singularity or Apptainer. Nothing else has to
be installed: the script installs Python and [Toil](https://toil.readthedocs.io), the
program that runs the workflow, and downloads the container images of the tools (see
[What the first run installs](#what-the-first-run-installs)). On many clusters Singularity
or Apptainer is loaded with a module, for example \`module load apptainer\`.

${treeBlock ? `## What is in this folder\n\n${treeBlock}\n\n` : ''}## Inputs

\`${jobFile}\` holds every input of the workflow. ${namingSentence}
${inputGroupsMd}
${fileYamlGuide}
${bidsSection ? '\n' + bidsSection : ''}
## Results

${resultsFolder}
${outputsMd}

## While it runs

| Command | What it does |
|---|---|
| \`bash run_workflow.sh --status\` | Says whether the run is active, on which machine, and shows the end of its log |
| \`bash run_workflow.sh --stop\` | Stops the run. Toil cancels the Slurm jobs it submitted |
| \`tail -f logs/leader.log\` | Follows what Toil reports |
| \`ls logs/steps/\` | The output of each Slurm job |

## When a run does not finish

What a run has completed is kept in \`.toil_jobstore\`. After fixing the cause:

\`\`\`bash
bash run_workflow.sh --continue    # continue: the steps that finished are not run again
bash run_workflow.sh --fresh       # discard the unfinished run and start over
\`\`\`

A continued run keeps the inputs it was started with. For changes to the job file or to
the workflow to take effect, start over with \`--fresh\`.

A run that ended before Toil had kept anything leaves no \`.toil_jobstore\`, so there is
nothing to continue. The script says so, and \`bash run_workflow.sh\` starts the workflow
again.
${unfinishedExtra[onUnfinishedRun] || ''}

### Without Slurm

\`\`\`bash
bash run_workflow.sh --local
\`\`\`

runs every step on the machine you are on, in the foreground. This suits a workstation or
a single node that you were given for an interactive session.

## All options

| Option | Effect |
|---|---|
| *(none)* | Prepare what is missing, then run on Slurm in the background |
| \`--prepare\` | Prepare (Python, Toil, images, a check of the workflow) and stop |
| \`--local\` | Run on this machine without Slurm, in the foreground |
| \`--continue\` | Continue the previous run, which did not finish |
| \`--fresh\` | Discard what the previous run left behind and start over |
| \`--outdir DIR\` | Write the results to \`DIR\` |
| \`--foreground\` / \`--detach\` | Stay in the terminal, or run in the background |
| \`--status\` | Say whether the run is active and show the end of its log |
| \`--stop\` | Stop the run |
| \`--remove-runtime\` | Delete the Python, uv and Toil that the script installed |
| \`--remove-images\` | Delete the tool images that the script downloaded |
| \`--help\` | Show the options, the inputs and the folders in use |

Every other option is passed on to \`toil-cwl-runner\`
([its options](https://toil.readthedocs.io/en/latest/cwl/running.html)).

The settings of the run (partition, account, time limit, cores and memory of the steps,
Toil options, setup commands) were chosen in the Execution tab of niBuild and are listed
in \`workflow_summary.md\`. They describe one cluster. To change them, upload this crate to
niBuild, edit them there and export the workflow again.

## What the first run installs

The script keeps what it installs in one folder, \`~/niBuild\`, which every niBuild workflow
of your account uses. A second workflow therefore starts without downloading anything that
the first one already fetched.

| In \`~/niBuild\` | What it is |
|---|---|
| \`uv-${UV_VERSION}/\`, \`python/\`, \`cache/\` | [uv](https://docs.astral.sh/uv/), the Python ${MANAGED_PYTHON_VERSION} it installs, and the packages it downloaded |
| \`toil-${TESTED_TOIL_VERSION}/\` | Toil ${TESTED_TOIL_VERSION} in a Python environment of its own, with the versions listed in \`toil-constraints.txt\` |
| \`images/\` | The container images of the tools, as Singularity files. \`images.log\` lists what was downloaded |
| \`bin/\` | A \`singularity\` link, on systems that only have \`apptainer\` |

A Toil ${TESTED_TOIL_VERSION} that is already on your \`PATH\` is used as it is, and nothing is installed
for it.

- **Somewhere else.** Set \`NIBUILD_HOME\` to the folder to use, for example in \`~/.bashrc\`:
  \`export NIBUILD_HOME=/path/to/folder\`. To move what is already there, move the whole
  folder and set \`NIBUILD_HOME\` to its new place. The folder has to be on a filesystem that
  the compute nodes see. \`CWL_SINGULARITY_CACHE\` names another folder for the images alone.
- **Removing it.** \`bash run_workflow.sh --remove-runtime\` deletes Python, uv and Toil and
  keeps the images. \`bash run_workflow.sh --remove-images\` deletes the images. Deleting the
  folder by hand does the same. The next run of a workflow puts back what it needs.
- **Without internet access.** The first run downloads uv from GitHub, Python and the
  Python packages through uv, and the images from their registry. Where that is not
  possible, \`NIBUILD_PYTHON\` names a Python ${TOIL_MIN_PYTHON} or newer to use in place of the downloaded
  one, and \`NIBUILD_UV\` a uv that is already installed. Images can be copied into the image
  folder from a machine that has them.
${apptainerCache}

## Tool images

The tools run in these container images:

${imageListMd}

An image named with \`@sha256:\` is one exact build, the same wherever the workflow runs.
One named with a tag only is whatever that tag points to when it is downloaded.
${jsSentence}

${templateSection}## More

- [Toil documentation](https://toil.readthedocs.io)
- [CWL user guide](https://www.commonwl.org/user_guide/)
- [niBuild on GitHub](https://github.com/KunaalAgarwal/niBuild)
- [RO-Crate](https://www.researchobject.org/ro-crate/)
`;
};
