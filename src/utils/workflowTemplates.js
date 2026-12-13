/**
 * Template generators for the CWL workflow bundle export.
 * Each function produces a text file for the exported ZIP.
 */
import { leaderJobSettings, runScriptSections } from './executionSettings.js';

/* ====================================================================
 *  Execution templates (Toil + Singularity/Apptainer)
 * ==================================================================== */

/** Wrap text in single quotes for bash, so nothing inside it is interpreted. */
const shQuote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

/** Replace everything but plain printable characters, for text that a script prints. */
const printable = (text) => String(text).replace(/[^\x20-\x7e]/g, '?');

/** Image references containing anything else are reported by the generated script, not downloaded. */
const SAFE_IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._/:-]*$/;

/**
 * The SIF file name that cwltool's Singularity layer (used internally by Toil)
 * generates for a `dockerPull: <image>` hint: every "/" becomes "_" and the
 * colon stays (`_normalize_sif_id` in cwltool/singularity.py).
 */
const sifFileName = (image) => `${(image.includes(':') ? image : `${image}_latest`).replace(/\//g, '_')}.sif`;

/**
 * The Toil release the generated scripts were last run with. Toil fixes its CWL
 * engine (cwltool) at one exact version, so the install commands in the scripts
 * name this release, and run_workflow.sh warns when it finds another one.
 * When this changes, check TOIL_MIN_PYTHON as well, and write the list of Toil
 * options again with that release (scripts/exportToilOptions.py).
 */
const TESTED_TOIL_VERSION = '9.6.0';

/** The oldest Python that TESTED_TOIL_VERSION installs on (its Requires-Python). */
const TOIL_MIN_PYTHON = '3.10';

/**
 * run_workflow.sh. `execution` holds the workspace's execution settings (see
 * utils/executionSettings.js) and `maxStepCores` the most cores any step asks
 * for. With neither, the script is the same as before the settings existed.
 */
export const generateRunWorkflowSh = (
    safeWorkflowName,
    runtimeInputs,
    dockerImages,
    execution = null,
    { maxStepCores = 1 } = {},
) => {
    const sections = runScriptSections(execution, { maxStepCores });
    // Toil takes the last value given for an option. The author's options follow
    // the folders this script proposes, so they can name others; the job store
    // comes after them because the script cleans it and restarts from it. It
    // also ends an option that takes several words (--preserve-environment A B).
    const toilArguments = sections.toilOptions
        ? `  --workDir "$WORK_DIR" \\
  --outdir "$BUNDLE_DIR/results" \\
  "\${toil_options[@]}" \\
  --jobStore "$JOB_STORE" \\`
        : `  --jobStore "$JOB_STORE" \\
  --workDir "$WORK_DIR" \\
  --outdir "$BUNDLE_DIR/results" \\`;
    const jobFile = `workflows/${safeWorkflowName}_job.yml`;
    const inputLines =
        runtimeInputs.length > 0
            ? [
                  `File inputs (set them in ${jobFile} before running):`,
                  ...runtimeInputs.map(({ name, type, isArray }) => `  ${name}  (${isArray ? `${type}[]` : type})`),
              ]
            : ['All inputs are pre-configured. No file inputs need to be set.'];
    const inputSection = inputLines.map((line) => `  echo ${shQuote(line)}`).join('\n');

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

    return `#!/usr/bin/env bash
# Run this workflow with Toil (toil-cwl-runner), using Singularity/Apptainer
# for the tool containers.
#
#     bash run_workflow.sh
#     bash run_workflow.sh --prefetch              (download images only)
#     bash run_workflow.sh --batchSystem slurm      (distribute steps as SLURM jobs)
#
# Needs the "singularity" command and Toil ${TESTED_TOIL_VERSION} (toil-cwl-runner), which
# needs Python ${TOIL_MIN_PYTHON} or newer:  pip install 'toil[cwl]==${TESTED_TOIL_VERSION}'
# Inputs and parameters:  ${jobFile}
# Results:                ./results
# Extra arguments are passed on to toil-cwl-runner.
set -euo pipefail

BUNDLE_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$BUNDLE_DIR"

if [ "\${1:-}" = "--help" ] || [ "\${1:-}" = "-h" ]; then
  echo "=== niBuild Workflow Runner (Toil + Singularity/Apptainer) ==="
  echo ""
  echo "Usage:  bash run_workflow.sh [toil-cwl-runner options]"
  echo "        bash run_workflow.sh --prefetch              (download images only)"
  echo "        bash run_workflow.sh --batchSystem slurm     (per-step SLURM jobs)"
  echo ""
  echo "Scheduler scripts:  sbatch slurm.sh | qsub pbs.sh | qsub sge.sh"
  echo ""
${inputSection}
  echo ""
  echo "Parameters and file paths are set in ${jobFile}."
  echo "Results are written to ./results."
  echo ""
  echo "Extra arguments are passed to toil-cwl-runner."
  echo "See: https://toil.readthedocs.io/en/latest/cwl/running.html"
  exit 0
fi

${sections.setup}if ! command -v singularity >/dev/null 2>&1; then
  echo 'Error: the "singularity" command was not found.' >&2
  if command -v apptainer >/dev/null 2>&1; then
    echo 'This system has "apptainer". Toil calls "singularity", so give it that name:' >&2
    echo '  mkdir -p "$HOME/bin" && ln -s "$(command -v apptainer)" "$HOME/bin/singularity"' >&2
    echo '  export PATH="$HOME/bin:$PATH"' >&2
  else
    echo 'Load it first, for example:  module load singularity   (or: module load apptainer)' >&2
  fi
  exit 1
fi

# ── Ensure all container images are available as SIF files ──
IMAGE_DIR="\${CWL_SINGULARITY_CACHE:-$BUNDLE_DIR/singularity_images}"
mkdir -p "$IMAGE_DIR"

fetch() {
  local name="$1" image="$2" partial
  if [ -f "$IMAGE_DIR/$name" ]; then
    echo "Already there: $name"
    return 0
  fi
  echo "Downloading $image ..."
  partial="$IMAGE_DIR/.partial-$$-$name"
  if ! singularity pull "$partial" "docker://$image"; then
    rm -f "$partial"
    echo "Error: could not download $image. The lines above give the reason." >&2
    echo "The usual reasons on a cluster:" >&2
    echo "  - no internet access: run this script on the login node" >&2
    echo "  - not enough disk space: APPTAINER_CACHEDIR and APPTAINER_TMPDIR choose where" >&2
    echo "    downloads are kept and unpacked (SINGULARITY_CACHEDIR and SINGULARITY_TMPDIR" >&2
    echo "    on Singularity)" >&2
    exit 1
  fi
  mv "$partial" "$IMAGE_DIR/$name"
}

${fetchLines}

if grep -rqs "InlineJavascriptRequirement" "$BUNDLE_DIR/workflows" "$BUNDLE_DIR/cwl"; then
  fetch 'node_alpine.sif' 'docker.io/node:alpine'
fi

echo "All images are in: $IMAGE_DIR"

if [ "\${1:-}" = "--prefetch" ]; then
  exit 0
fi

# ── Check Toil ──
# The Toil release this script was tested with. Toil fixes its CWL engine
# (cwltool) at one exact version, so installing this release gives both.
TESTED_TOIL_VERSION='${TESTED_TOIL_VERSION}'

toil_install_hint() {
  echo "Install Toil $TESTED_TOIL_VERSION once, in a Python environment of your own:" >&2
  echo "  python3 -m venv ~/toil-env" >&2
  echo "  ~/toil-env/bin/pip install 'toil[cwl]==$TESTED_TOIL_VERSION'" >&2
  echo 'and make it available in this shell with:' >&2
  echo '  source ~/toil-env/bin/activate' >&2
  echo 'It needs Python ${TOIL_MIN_PYTHON} or newer (check with: python3 --version). If yours is older,' >&2
  echo 'load a newer one first (on a cluster, for example: module load python) or use' >&2
  echo 'a conda environment.' >&2
}

if ! command -v toil-cwl-runner >/dev/null 2>&1; then
  echo 'Error: toil-cwl-runner was not found.' >&2
  toil_install_hint
  exit 1
fi

# The command can be there and still not start, for example when Toil was
# installed without its CWL support. Asking for the version shows that now.
if ! toil_version="$(toil-cwl-runner --version 2>&1)"; then
  echo 'Error: toil-cwl-runner is installed but does not start. It reported:' >&2
  printf '%s\\n' "$toil_version" | tail -n 3 | sed 's/^/  /' >&2
  echo 'The usual reason: Toil was installed without its CWL support ("pip install toil"' >&2
  echo 'in place of "toil[cwl]"). On a cluster, the Python it was installed with may' >&2
  echo 'also have to be loaded first (module load python).' >&2
  toil_install_hint
  exit 1
fi
toil_version="$(printf '%s\\n' "$toil_version" | tail -n 1)"
if [ "$toil_version" != "$TESTED_TOIL_VERSION" ]; then
  echo "Warning: this script was tested with Toil $TESTED_TOIL_VERSION; this is Toil \${toil_version:-of an unknown version}." >&2
  echo "The workflow is started anyway. If it fails, install the tested release:" >&2
  echo "  pip install 'toil[cwl]==$TESTED_TOIL_VERSION'" >&2
fi

# ── Run the workflow ──
export CWL_SINGULARITY_CACHE="$IMAGE_DIR"

JOB_STORE="$BUNDLE_DIR/.toil_jobstore"
WORK_DIR="$BUNDLE_DIR/.toil_work"
mkdir -p "$WORK_DIR"

# Toil keeps its job state in the job store. A fresh run needs it empty, so what
# a previous run left behind is cleaned first. With --restart it is kept, and
# Toil continues the failed run from it.
restart=false
for arg in "$@"; do
  if [ "$arg" = "--restart" ]; then
    restart=true
  fi
done
if [ "$restart" = false ] && [ -d "$JOB_STORE" ]; then
  toil clean "$JOB_STORE" 2>/dev/null || rm -rf "$JOB_STORE"
fi

${sections.toilOptions}${sections.schedulers}status=0
toil-cwl-runner --singularity \\
${toilArguments}
  "$@" \\
  "workflows/${safeWorkflowName}.cwl" \\
  "${jobFile}" || status=$?

# Clean up the job store after a successful run
if [ "$status" -eq 0 ] && [ -d "$JOB_STORE" ]; then
  toil clean "$JOB_STORE" 2>/dev/null || true
fi
if [ -d "$WORK_DIR" ]; then
  find "$WORK_DIR" -depth -type d -empty -delete 2>/dev/null || true
fi
exit "$status"
`;
};

/**
 * What differs between the three scheduler scripts: how a job is described to
 * the scheduler, and which batch system Toil is told to use.
 */
const SCHEDULERS = {
    slurm: {
        name: 'SLURM',
        title: 'SLURM job script',
        submit: 'sbatch slurm.sh',
        directive: '#SBATCH',
        job: (jobName, leader) => [
            `--job-name=${jobName}`,
            '--output=slurm-%j.out',
            `--time=${leader.time}`,
            '--cpus-per-task=1',
            `--mem=${leader.memory.slurm}`,
        ],
        partition: (name) => `--partition=${name}`,
        account: (name) => `--account=${name}`,
        enterSubmitDir: 'cd "${SLURM_SUBMIT_DIR:-$PWD}"\n',
        batchSystem: 'slurm',
    },
    pbs: {
        name: 'PBS',
        title: 'PBS/Torque job script',
        submit: 'qsub pbs.sh',
        directive: '#PBS',
        job: (jobName, leader) => [
            `-N ${jobName}`,
            '-o pbs-output.log',
            '-j oe',
            `-l walltime=${leader.time}`,
            '-l nodes=1:ppn=1',
            `-l mem=${leader.memory.pbs}`,
        ],
        partition: (name) => `-q ${name}`,
        account: (name) => `-A ${name}`,
        enterSubmitDir: 'cd "${PBS_O_WORKDIR:-$PWD}"\n',
        batchSystem: 'torque',
    },
    sge: {
        name: 'SGE',
        title: 'SGE/UGE job script',
        submit: 'qsub sge.sh',
        directive: '#$',
        job: (jobName, leader) => [
            `-N ${jobName}`,
            '-o sge-output.log',
            '-j y',
            '-cwd',
            `-l h_rt=${leader.time}`,
            `-pe ${leader.parallelEnv} 1`,
            `-l h_vmem=${leader.memory.sge}`,
        ],
        partition: (name) => `-q ${name}`,
        account: (name) => `-P ${name}`,
        // "-cwd" above already starts the job in the folder it was submitted from.
        enterSubmitDir: '',
        batchSystem: 'grid_engine',
    },
};

/**
 * A scheduler script: the job that runs Toil (the leader) for the whole
 * workflow. `execution` holds the workspace's execution settings (see
 * utils/executionSettings.js). The settings for the step jobs are not written
 * here but in run_workflow.sh, so they also apply when that script is run
 * directly.
 */
function schedulerScript(scheduler, safeWorkflowName, execution) {
    const { name, title, submit, directive, job, partition, account, enterSubmitDir, batchSystem } =
        SCHEDULERS[scheduler];
    const leader = leaderJobSettings(execution);

    // A partition or account that was not set stays as a switched-off line to fill in.
    const jobLines = [
        ...job(safeWorkflowName, leader).map((line) => `${directive} ${line}`),
        leader.partition ? `${directive} ${partition(leader.partition)}` : `#${directive} ${partition('CHANGE_ME')}`,
        leader.account ? `${directive} ${account(leader.account)}` : `#${directive} ${account('CHANGE_ME')}`,
    ].join('\n');
    const switchedOffNote =
        leader.partition && leader.account
            ? ''
            : `#      Lines that start with "#${directive}" are switched off; remove one "#" to use them.\n`;

    // With setup commands set in niBuild, run_workflow.sh loads what the job needs.
    const setupNote = leader.hasSetup
        ? `#   3. run_workflow.sh runs the setup commands that were set for this workflow in
#      niBuild. They have to make "singularity" and "toil-cwl-runner" available
#      inside this job; change them in run_workflow.sh if your cluster needs others.`
        : `#   3. Edit the lines below so that "singularity" and "toil-cwl-runner" are
#      available inside this job.`;
    const setupLines = leader.hasSetup
        ? ''
        : `# module load apptainer              # or: module load singularity
# module load python                 # only if ~/toil-env was created with a module's Python
# source ~/toil-env/bin/activate     # the Python environment where toil[cwl]==${TESTED_TOIL_VERSION} is installed

`;

    return `#!/usr/bin/env bash
${jobLines}
#
# ${title} — Toil leader with native batch integration.
# Submit from inside the unzipped bundle folder:
#     ${submit}
#
# This job runs the Toil leader, which submits each workflow step as its own
# ${name} job with resources from the CWL ResourceRequirement hints. The leader
# itself is lightweight (coordination only), so it needs minimal CPU and memory
# but a long walltime since it waits for step jobs to complete.
#
# Before the first submission:
#   1. Adjust the walltime above if your workflow takes longer than ${leader.hasOwnTime ? leader.time : '12 hours'}.
${switchedOffNote}#   2. Install Toil ${TESTED_TOIL_VERSION} once, on the login node. It needs Python ${TOIL_MIN_PYTHON} or newer
#      (check with: python3 --version). If yours is older, load a newer one
#      first, for example: module load python, or use a conda environment.
#          python3 -m venv ~/toil-env
#          ~/toil-env/bin/pip install 'toil[cwl]==${TESTED_TOIL_VERSION}'
${setupNote}
#   4. Run  bash run_workflow.sh --prefetch  on the login node. Compute nodes
#      often have no internet access.

${setupLines}set -euo pipefail

${enterSubmitDir}if [ ! -f run_workflow.sh ]; then
  echo "Error: run_workflow.sh is not in $PWD." >&2
  echo "Submit this job from inside the unzipped bundle folder." >&2
  exit 1
fi

bash run_workflow.sh --batchSystem ${batchSystem} "$@"
`;
}

export const generateSlurmSh = (safeWorkflowName, execution = null) =>
    schedulerScript('slurm', safeWorkflowName, execution);

export const generatePbs = (safeWorkflowName, execution = null) => schedulerScript('pbs', safeWorkflowName, execution);

export const generateSge = (safeWorkflowName, execution = null) => schedulerScript('sge', safeWorkflowName, execution);

/* ====================================================================
 *  README template
 * ==================================================================== */

export const generateReadme = (safeWorkflowName, runtimeInputs, dockerImages, hasBIDS = false) => {
    const inputListMd =
        runtimeInputs.length > 0
            ? runtimeInputs
                  .map(({ name, type, isArray }) => {
                      const typeLabel = isArray ? `${type}[]` : type;
                      return `- \`${name}\` — ${typeLabel}`;
                  })
                  .join('\n')
            : '- *(No runtime file inputs — all inputs are scalar parameters)*';

    const imageListMd = dockerImages.map((img) => `docker pull ${img}`).join('\n');

    return `# niBuild Workflow Bundle

This bundle contains a CWL (Common Workflow Language) workflow generated by [niBuild](https://github.com/KunaalAgarwal/niBuild).

## Contents

- \`workflows/${safeWorkflowName}.cwl\` — Main workflow file
- \`workflows/${safeWorkflowName}_job.yml\` — Job file with pre-configured parameters
- \`cwl/\` — Tool definitions used by the workflow
- \`Dockerfile\` — Recipe for building the Docker orchestration container
- \`run.sh\` — Entrypoint script for the Docker container
- \`prefetch_images.sh\` — Pre-pull tool Docker images (optional)
- \`Singularity.def\` — Recipe for building the Singularity/Apptainer orchestration container
- \`run_singularity.sh\` — Entrypoint script for the Singularity container
- \`prefetch_images_singularity.sh\` — Convert Docker images to Singularity SIF files (optional)
- \`ro-crate-metadata.json\` — [Workflow RO-Crate](https://w3id.org/workflowhub/workflow-ro-crate/1.0) metadata (JSON-LD)

## How It Works

This workflow uses a **two-layer container architecture**:

1. **Tool containers** (e.g. \`brainlife/fsl:6.0.5\`) — Pre-built images hosted on Docker Hub
   containing neuroimaging software (FSL, AFNI, ANTs, FreeSurfer, etc.). Each CWL tool
   definition references its required container image. You do not build these yourself.

2. **Orchestration container** (built from \`Dockerfile\` or \`Singularity.def\`) — Contains
   [cwltool](https://github.com/common-workflow-language/cwltool), the CWL execution engine,
   along with your workflow and job files. When run, cwltool reads the CWL workflow and
   launches the appropriate tool containers to execute each processing step.

You can also skip the orchestration container entirely and run cwltool directly on your
machine (see Option 2 below).

## Runtime File Inputs

These inputs must be supplied by editing the job file before running:

${inputListMd}

All scalar parameters (thresholds, flags, etc.) are pre-configured in the job file.

---

## Option 1: Run with Docker

Only Docker is required. No Python or cwltool installation needed — the orchestration
container includes everything.

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/)

### 1. Unzip and (optionally) pre-pull tool images

\`\`\`bash
unzip ${safeWorkflowName}.crate.zip -d my_workflow
cd my_workflow

# Optional: pre-download tool container images so the first run doesn't stall.
# Without this, cwltool will pull images on-the-fly as needed.
bash prefetch_images.sh
\`\`\`

### 2. Edit the Job File

Open \`workflows/${safeWorkflowName}_job.yml\` and replace file path placeholders with
your actual data paths. Use \`/data/...\` paths (e.g. \`/data/my_brain.nii.gz\`) to match
the volume mount in the run command below.

### 3. Build the Orchestration Container

This builds a container with cwltool and your workflow files inside. It does **not**
include your data or the tool containers — those are handled separately at runtime.

\`\`\`bash
docker build -t my-pipeline .
\`\`\`

### 4. Run the Workflow

\`\`\`bash
docker run --rm \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  -v /path/to/data:/data \\
  -v /path/to/output:/output \\
  my-pipeline
\`\`\`

**What the volume mounts do:**

| Mount | Purpose |
|-------|---------|
| \`-v /var/run/docker.sock:...\` | Gives the orchestration container access to Docker so cwltool can launch tool containers |
| \`-v /path/to/data:/data\` | Makes your input data available inside the container at \`/data\` — job file paths should use \`/data/...\` |
| \`-v /path/to/output:/output\` | Where cwltool writes workflow results (output directory) |

Pass \`--help\` to see usage info, or add cwltool flags (e.g. \`--verbose\`):

\`\`\`bash
docker run my-pipeline --help
docker run --rm -v ... my-pipeline --verbose
\`\`\`

---

## Option 2: Run with cwltool Directly

Run cwltool on your machine without an orchestration container. cwltool will still use
Docker (or Singularity) to run the individual tool containers.

### Prerequisites

- Python 3 with pip
- [cwltool](https://github.com/common-workflow-language/cwltool): \`pip install cwltool\`
- [Docker](https://docs.docker.com/get-docker/) (for tool containers)

### Windows Users

CWL requires a Unix-like environment. Use WSL (Windows Subsystem for Linux):

1. Install WSL: \`wsl --install\` (then restart)
2. In WSL: \`sudo apt update && sudo apt install python3 python3-pip\`
3. \`pip install cwltool\`

### 1. Unzip

\`\`\`bash
unzip ${safeWorkflowName}.crate.zip -d my_workflow
cd my_workflow
chmod +x workflows/${safeWorkflowName}.cwl run.sh run_singularity.sh prefetch_images.sh prefetch_images_singularity.sh
\`\`\`

### 2. Edit the Job File

Open \`workflows/${safeWorkflowName}_job.yml\` and replace file path placeholders with your actual data paths.

### 3. Run

\`\`\`bash
cwltool workflows/${safeWorkflowName}.cwl workflows/${safeWorkflowName}_job.yml
\`\`\`

With a specific output directory:

\`\`\`bash
cwltool --outdir ./results workflows/${safeWorkflowName}.cwl workflows/${safeWorkflowName}_job.yml
\`\`\`

---

## Option 3: Run with Singularity/Apptainer (for HPC)

[Singularity](https://sylabs.io/singularity/) (now [Apptainer](https://apptainer.org/))
is the standard container runtime on HPC clusters. Unlike Docker, it does **not require
root access**, making it suitable for shared compute environments.

cwltool natively supports Singularity — when you pass the \`--singularity\` flag, it reads
the same \`DockerRequirement\` from each CWL tool definition but uses Singularity to pull
and run the container instead of Docker.

### Prerequisites

- [Singularity](https://sylabs.io/singularity/) or [Apptainer](https://apptainer.org/) (v3.0+)
- Python 3 with pip
- [cwltool](https://github.com/common-workflow-language/cwltool): \`pip install cwltool\`

### 1. Unzip and (optionally) pre-convert images

\`\`\`bash
unzip ${safeWorkflowName}.crate.zip -d my_workflow
cd my_workflow

# Optional: convert Docker images to Singularity SIF files ahead of time.
# This is recommended on HPC compute nodes with limited internet access —
# run this on a login node, then transfer the .sif files.
# Without this, cwltool will auto-pull and convert images at runtime.
bash prefetch_images_singularity.sh
\`\`\`

### 2. Edit the Job File

Open \`workflows/${safeWorkflowName}_job.yml\` and replace file path placeholders with your actual data paths.

### 3. Run

\`\`\`bash
cwltool --singularity --outdir ./results \\
  workflows/${safeWorkflowName}.cwl \\
  workflows/${safeWorkflowName}_job.yml
\`\`\`

Or use the provided run script:

\`\`\`bash
bash run_singularity.sh
\`\`\`

### Alternative: Using the Singularity Orchestration Container

You can also build an orchestration container (similar to the Docker approach):

\`\`\`bash
singularity build my-pipeline.sif Singularity.def
singularity run --bind /path/to/data:/data --bind /path/to/output:/output my-pipeline.sif
\`\`\`

---

## Tool Container Images

This workflow uses the following container images (hosted on Docker Hub).
Both Docker and Singularity can pull these — Singularity uses the \`docker://\` URI prefix.

\`\`\`bash
${imageListMd}
\`\`\`

## Key Concepts

| Term | Description |
|------|-------------|
| **Container image** | A packaged filesystem with an OS and software pre-installed — a "frozen environment" you can run anywhere |
| **Dockerfile / Singularity.def** | Text recipes for building container images. \`docker build\` and \`singularity build\` read these to produce images |
| **Volume mount** (\`-v\` / \`--bind\`) | Makes a directory on your host machine accessible inside the container |
| **cwltool** | The CWL execution engine — reads the workflow CWL and launches tool containers for each step |
| **Docker-in-Docker** | The orchestration container uses the Docker socket (\`/var/run/docker.sock\`) to launch tool containers |

## Troubleshooting

### Docker not found
Ensure Docker is running: \`docker --version\`

### Permission denied on Docker
Add your user to the docker group: \`sudo usermod -aG docker $USER\` (log out and back in)

### Validation errors
Validate the workflow: \`cwltool --validate workflows/${safeWorkflowName}.cwl\`

### Singularity: FUSE/mount errors
On some HPC systems you may need \`--fakeroot\` or ask your admin to configure user namespaces.

### Singularity: image cache location
Set \`SINGULARITY_CACHEDIR\` to control where SIF files are stored:
\`export SINGULARITY_CACHEDIR=/scratch/$USER/.singularity\`

## RO-Crate Metadata

This bundle conforms to the [Workflow RO-Crate 1.0](https://w3id.org/workflowhub/workflow-ro-crate/1.0) profile.
The \`ro-crate-metadata.json\` file at the bundle root describes all workflow components
in JSON-LD format, enabling discovery and reuse through platforms like [WorkflowHub](https://workflowhub.eu/).

${
    hasBIDS
        ? `## Running with a BIDS Dataset

This workflow supports automatic input resolution from BIDS-formatted datasets.
The resolver script reads your existing \`job.yml\` (which contains pre-configured scalar
parameters like thresholds and flags) and merges in the resolved BIDS file paths,
so no parameters are lost.

### Prerequisites
- A BIDS-valid dataset (validated with https://bids-validator.readthedocs.io)
- Python 3.6+ (standard library only — no additional packages required)

### Usage

**Important:** The \`--bids-dir\` / \`--bids\` argument must be an **absolute path** to your
BIDS dataset root directory (e.g. \`/home/user/data/my_bids_dataset\`, not a relative path).

\`\`\`bash
# Docker-based execution:
./run.sh --bids /absolute/path/to/your/bids/dataset

# Direct cwltool execution:
python3 resolve_bids.py \\
  --bids-dir /absolute/path/to/your/bids/dataset \\
  --query bids_query.json \\
  --job workflows/${safeWorkflowName}_job.yml \\
  --output job.yml \\
  --relative-to .
cwltool workflows/${safeWorkflowName}.cwl job.yml
\`\`\`

The \`--job\` flag tells the resolver to read the existing job file first, preserving all
scalar parameters. The \`--output\` flag specifies where to write the merged result.

### Manual Override
You can edit \`workflows/${safeWorkflowName}_job.yml\` directly to specify custom file paths
without using the BIDS resolver.

`
        : ''
}## Resources

- [CWL User Guide](https://www.commonwl.org/user_guide/)
- [cwltool Documentation](https://github.com/common-workflow-language/cwltool)
- [niBuild GitHub](https://github.com/KunaalAgarwal/niBuild)
- [RO-Crate Specification](https://www.researchobject.org/ro-crate/)
`;
};
