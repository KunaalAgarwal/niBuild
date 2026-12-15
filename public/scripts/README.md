The following provides details on executing the workflow. For additional information please see the [Toil](https://toil.readthedocs.io) 
and [CWL](https://www.commonwl.org/user_guide/) documentation.

![alt text](images/output_skeleton.svg)

The workflow bundle contains the Common Workflow Language (CWL) source code for all tool files and the workflow, the workflow
job file where input paths are specified, the run_workflow.sh script, and metadata files. After unzipping the workflow bundle, 
the user should edit the workflow job file to specify the paths of their input data files. This is the only way the workflow knows what files
to operate on. It is also another opportunity to edit the parameters of the tools. Note that any standard template files
are automatically included in the workflow bundle and the path is in the job file.

```
unzip <name>.crate.zip -d <location>
cd <location> 
```

For workflows using BIDS directories as inputs the user should run ```python3 resolve_bids.py --bids-dir /path/to/your/bids_dataset --query bids_query.json --job workflows/<name>_job.yml``` which automatically updates the workflow job file.
For workflows with multiple BIDS datasets the user should run: 
```
python3 resolve_bids.py \
  --bids-dir dataset_1=</path/to/your/bids_dataset1> \
  --bids-dir dataset_2=</path/to/your/bids_dataset2> \
  --query bids_query.json \
  --job workflows/<name>_job.yml
```

After the workflow job file has been edited, the workflow can be executed locally or on high performance clusters (HPCs). As previously mentioned, the run_workflow.sh script handles
all aspects of running the workflow. This script utilizes the ```toil-cwl-runner``` package under the hood and proceeds in two phases:
setup and execution. The setup phase is characterized by building the runtime in the ```~/nibuild``` directory which consists of installing a virtual environment with
the appropriate version of ```toil-cwl-runner``` installed, prefetching the Apptainer images into a cache, and validating the workflow via ```toil-cwl-runner --validate workflow.cwl``` which
ensures the workflow CWL is properly formatted prior to execution. The execution phase differs between local and HPC execution.
In the local case, toil sets the batch system to ```single_machine``` and in the HPC case, the appropriate batch system can be specified (SLURM is the default) and toil is able to submit
jobs to the scheduler via ```sbatch``` calls. In HPC systems, ```bash run_workflow.sh``` should be run on the login node because it likely has internet access which is necessary
for image pulls. Note that the ```niBuild/``` directory is crate independent and can be used by different workflows which saves resources and time. For example, a second workflow 
which uses the same images as the first will not need to install anything new during the setup phase (venv and images already present).

The very first install of the ```nibuild/``` directory includes:
- `uv-0.13.15/`, `python/`, `cache/`: [uv](https://docs.astral.sh/uv/), the Python 3.12 it installs, and the packages it downloaded
- `toil-9.6.0/`: Toil 9.6.0 in a Python environment of its own, with the versions listed in `toil-constraints.txt`
  - If toil is already on PATH it is used as is.
- `images/`:  The container images of the tools, as Singularity files. `images.log` lists what was downloaded
- `bin/`: A `singularity` link, on systems that only have `apptainer`

Following the execution of the workflow, the crate will additionally contain: `.niBuild_run` which describes the last run and
`logs/`. If the workflow ran successfully there will additionally be a ```results/``` directory. If the workflow failed then
there will be a ```.toil_jobstore/``` which represents the cached intermediate results which the next run of the workflow can build upon if desired
(successful workflows automatically clean this up). 

### ```run_workflow.sh``` flags: 

The ```bash run_workflow.sh``` script takes many flags. In addition, to the flags detailed below, any flags associated with ```toil```
are directly passed through. Many flags were directly configured in the niBuild UI (e.g. partition, account, time limit, etc.) and are listed in the
```workflow_summary.md``` files.

```bash run_workflow --help``` provides a description of the usage.

The first flag in the script specifies the "mode" of the execution and can be left empty.
- **Run** mode (no flag passed): Both phases of the script are executed as setup attempts to install any aspects of the runtime that are not already present and the workflow is subsequently executed
- **Prepare** mode (```bash run_workflow.sh --prepare```): Setup phase alone

General flags: 
- ```bash run_workflow --local``` specifies the workflow is being run on a single machine. The absence of this flag indicates the workflow is being run
on a cluster. This automatically runs the workflow in the foreground.
- ```bash run_workflow --continue``` specifies that the workflow should use the ```.toil_jobstore/``` to start from the previous point of failure.
- ```bash run_workflow --fresh``` specifies the workflow should ignore the ```.toil_jobstore/``` and start from scratch after a previous failure. 
- ```bash run_workflow --remove-runtime``` removes the niBuild runtime within the ```nibuild/``` dir. Only ```nibuild/images``` remain.
Nothing about the workflow is executed here.
- ```bash run_workflow --remove-images``` removes the ```nibuild/images``` directory. Nothing about the workflow is executed here. Can be run in conjunction with ```--remove-images```.

Flags useful when running on HPCs: 
- ```bash run_workflow.sh --status```: reports the workflow status when the workflow is detached 
- ```bash run_workflow.sh --stop```: terminates the workflow status when the workflow is detached
  - After any unfinished (failed runs) ```bash run_workflow.sh``` requires the user to pass one of these flags before running.
- ```bash run_workflow.sh --outdir <absolute_path>``` or ```--outdir=<relative_path>```: specifies a path for the results of the workflow. The default when this flag is absent is ```results/``` in the crate directory.
The relative path has ```BUNDLE_DIR/``` prefixed onto it. 
- ```bash run_workflow.sh --foreground```: runs the workflow while attached to the current terminal process (as opposed to a separate process) and keeps this process alive until the workflow terminates.
When this flag is absent, the process is run in the background by default.

### Environment variables:

If the user desires, they can set environment variables that the output crate will directly interact with. As a default, all environment variables are assumed to be absent. 

- NIBUILD_HOME: ~/niBuild
- CWL_SINGULARITY_CACHE: NIBUILD_HOME/images
- NIBUILD_RESULTS_DIR: results (relative to crate)
- NIBUILD_PYTHON: auto detected from PATH
- NIBUILD_UV: downloaded by script
- NIBUILD_UV_URL: github url of uv version
- UV_PYTHON_INSTALL_MIRROR: alternate source for uv's managed python builds
- UV_DEFAULT_INDEX: alternate PyPI index for pip install
- APPTAINER_CACHEDIR: where apptainer stores temp files
