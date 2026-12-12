# CWL Workflow Bundle

This bundle contains a packed CWL (Common Workflow Language) workflow that is ready to run.

## Contents

- `<name>.cwl` - The complete workflow with all tool definitions inlined (where `<name>` is your workflow name)

## Prerequisites

You'll need [Toil](https://toil.readthedocs.io/) with CWL support installed:

```bash
pip install 'toil[cwl]'
```

## Running the Workflow

### Basic execution

```bash
toil-cwl-runner <name>.cwl --input <your_input_file.nii.gz>
```

### With Singularity (for HPC environments)

```bash
toil-cwl-runner --singularity <name>.cwl --input <your_input_file.nii.gz>
```

### With native SLURM batch integration

```bash
toil-cwl-runner --singularity --batchSystem slurm <name>.cwl --input <your_input_file.nii.gz>
```

## Viewing Workflow Inputs

To see all available inputs and their types:

```bash
toil-cwl-runner --make-template <name>.cwl
```

This will generate a YAML template showing all inputs you can provide.

## Validating the Workflow

To validate the workflow without running it:

```bash
toil-cwl-runner --validate <name>.cwl
```

## Troubleshooting

- **Singularity not found**: Load it with `module load singularity` (or `module load apptainer`), or use `--docker` for Docker containers
- **Permission denied**: You may need to add your user to the `docker` group if using Docker
- **Job store conflict**: Clean the job store with `toil clean <jobStore>` before retrying, or pass `--restart` to resume a failed run

## Learn More

- [CWL User Guide](https://www.commonwl.org/user_guide/)
- [Toil CWL Documentation](https://toil.readthedocs.io/en/latest/running/cwl.html)
- [CWL Specification](https://www.commonwl.org/v1.2/)