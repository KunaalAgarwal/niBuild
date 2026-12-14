# Execution checks

From the repository root:

```bash
node utils/execution_tests/test_settings.mjs            # every checks file
node utils/execution_tests/test_settings.mjs script     # only the files whose name starts with "script"
```

The runner loads each `*_checks` file in this folder. They use the same modules as the app and need no browser, no Toil and no network connection.

| File | What it checks |
| --- | --- |
| `settings_checks.js` | The settings of the Execution tab: what counts as a usable value, what the strict check reports and where, the cores and memory written on each workflow step (also inside custom nodes, down to the 4 GB baseline), the rows of the Changes tab, and the text of the exported `run_workflow.sh` for many combinations of settings. |
| `script_checks.js` | `run_workflow.sh` as a program. The script is generated and run in a temporary folder with stand-ins for every program it would call (`singularity`, `apptainer`, `toil-cwl-runner`, `toil`, `cwltool`, `sbatch`, `uv`, `python`, `curl`). The stand-ins are small executable files that the checks write; each logs how it was called. Covered: the order of the arguments given to Toil, the results folder, each row of the restart table, `--local`, a missing `sbatch`, `--setup-only`, a second run without downloads, the background run with `--status` and `--stop`, the `singularity` link where only `apptainer` exists, the runtime folder with its marker, `--remove-runtime` and `--remove-images`, and images shared between two crates. |
| `image_checks.js` | The file name that the script stores each image under, compared with the name that the CWL runner installed on this machine looks for (`image_names.py`), the table that turns a tag into a build, and the reference written for an image. |
| `crate_checks.js` | A whole crate built the way the Generate button builds it: its files, how the workflow and tool files name their images, what `workflow_summary.md` and `ro-crate-metadata.json` say about execution, and the export without an image digest table. |
| `digest_checks.mjs` | `scripts/fetchImageDigests.mjs`, the build step that asks Docker Hub which build each tag names, against answers written in the file. Nothing is sent anywhere. |

`_fixtures.js` holds what they share: a small workspace, a stand-in for the web server that an export fetches from, and the crate of a canvas as a map from file path to text. `utils/authoring_tests/test_execution.mjs` uses it too, for the same settings set through the authoring API.

What the checks use when it is there:

- `bash`, to run the scripts and to check their syntax (`bash -n`). `shellcheck` is run as well when it is installed.
- A Python that has `cwltool` installed, for the image file names. It is `python3`, or the one named by `NIBUILD_TEST_PYTHON`. Without one, that check is skipped and says so.

## After changing the Toil release

`TESTED_TOIL_VERSION` in `src/utils/workflowTemplates.js` is the release that an exported workflow runs with. After changing it, with a Python that has that release installed:

1. Check `TOIL_PINNED_CWLTOOL`, `TOIL_MIN_PYTHON` and `TOIL_PYTHON_VERSIONS` beside it.
2. Write the list of Toil options again: `python3 scripts/exportToilOptions.py` (it writes `src/data/toilOptions.json`).
3. Write the versions of everything Toil needs again: `python3 scripts/exportToilConstraints.py` (it writes `public/scripts/toil-constraints.txt`, which goes into every crate). This one installs the release into a new environment with uv and needs internet access. Its first lines say what to do where that is not possible.
4. Check the image file naming: run the checks here. `image_checks.js` fails when `sifFileName` and the installed runner disagree.
