# CWL tool definitions

This folder holds one CWL (Common Workflow Language, v1.2) file for each tool that niBuild
offers, in one folder per library (`fsl/`, `afni/`, `freesurfer/`, `ants/` and so on). niBuild
reads them to know a tool's inputs, outputs, container image and resource request, and copies
the ones that a workflow uses into the crate it exports.

## Running an exported workflow

An exported crate (`<name>.crate.zip`) holds the workflow (`workflows/<name>.cwl`), its inputs
and parameters (`workflows/<name>_job.yml`), the tool files it uses (`cwl/`) and a script that
runs it:

```bash
unzip <name>.crate.zip -d my_workflow && cd my_workflow
# edit workflows/<name>_job.yml
bash run_workflow.sh
```

You need `bash`, `curl` or `wget`, and Singularity or Apptainer. Nothing else has to be
installed. The first run installs Python and [Toil](https://toil.readthedocs.io/) into
`~/niBuild`, downloads the container images of the tools, and starts the workflow. Each step
runs as a Slurm job. Later runs, and other crates, use what is already there.

| Command | What it does |
| --- | --- |
| `bash run_workflow.sh --local` | Runs every step on the machine you are on, without Slurm |
| `bash run_workflow.sh --setup-only` | Installs and downloads what is missing, checks the workflow, and stops |
| `bash run_workflow.sh --status` | Says whether a run is active and shows the end of its log |
| `bash run_workflow.sh --restart` | Continues a run that did not finish |
| `bash run_workflow.sh --fresh` | Discards an unfinished run and starts over |
| `bash run_workflow.sh --help` | Lists every option, the inputs and the folders in use |

The `README.md` inside the crate describes all of this for its workflow, including how to
move or remove `~/niBuild`.

## With a CWL runner of your own

The workflow and the tool files are plain CWL, so any CWL runner can read them. With
[cwltool](https://github.com/common-workflow-language/cwltool) installed, for example:

```bash
cwltool --validate workflows/<name>.cwl
cwltool --make-template workflows/<name>.cwl
cwltool --singularity --outdir results workflows/<name>.cwl workflows/<name>_job.yml
```

The first checks the workflow without running it, the second prints every input it takes,
and the third runs it on the machine you are on. `toil-cwl-runner` takes the same last
line. It has no `--validate` and no `--make-template`.

## Troubleshooting

- **Singularity not found**: on many clusters it is a module. Load it with
  `module load singularity` or `module load apptainer`, or add that line to the setup
  commands in niBuild's Execution tab before exporting.
- **A previous run did not finish**: `bash run_workflow.sh --restart` continues it and
  `bash run_workflow.sh --fresh` starts over.

## Learn more

- [CWL User Guide](https://www.commonwl.org/user_guide/)
- [Toil CWL documentation](https://toil.readthedocs.io/en/latest/cwl/running.html)
- [CWL specification](https://www.commonwl.org/v1.2/)
