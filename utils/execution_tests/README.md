# Execution settings checks

From the repository root, run `node utils/execution_tests/test_settings.mjs`. It checks the settings of the Execution tab with the same modules the app uses: what counts as a usable value, the cores and memory written on each workflow step (also inside custom nodes), the rows the Changes tab shows, and the exported `run_workflow.sh`, `slurm.sh`, `pbs.sh` and `sge.sh`. It needs neither a browser nor Toil; `bash` is used to syntax-check the scripts when it is available.

`src/data/toilOptions.json` lists the options of one Toil release. After changing `TESTED_TOIL_VERSION` in `src/utils/workflowTemplates.js`, write the list again with `python3 scripts/exportToilOptions.py`, using a Python that has that release installed.
