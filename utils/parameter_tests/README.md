# Parameters editor checks

From the repository root, run `node utils/parameter_tests/test_types.mjs` to audit every registered tool input using the same parser, draft functions, and CWL builder as the editor. This checks type coverage, representative values and defaults, scatter shapes, gather, and conflicts. Set `VALIDATE_CWL=1` to also validate representative generated workflows with an installed `cwltool`.

Run `npm run dev` and then `node utils/parameter_tests/test_editor.mjs` with Playwright and Chromium available. Override `NIBUILD_URL` if the dev server uses a different port. `PLAYWRIGHT_MODULE` and `CHROME_BIN` can point to an existing Playwright installation and browser executable.

The browser uses a disposable workspace. It checks the sidebar and expanded tab share a draft, invalid edits stay out of the preview, and Save, Undo, and Redo update the visible CWL. It compares the downloaded workflow with the preview and checks typed job values, two-step custom workflow saves, guarded close, and a stored fMRIPrep pipeline node loading as a tool node. Set `PARAM_SIDEBAR_IMAGE` and `PARAM_TAB_IMAGE` to capture the two layouts as PNGs.

Run `bash utils/workflow_tests/test_workflow_generation.sh` for the existing workflow fixtures. These checks generate and validate CWL without running neuroimaging containers.
