# Browser authoring verification

The checks below ran on a loopback development deployment on December 10, 2026. They used the actual niBuild frontend, bundled CWL files and isolated client profiles. No public service was provisioned and no neuroimaging job was run.

## Milestone 2 acceptance

The initial smoke test passed on the current branch before the milestone changes. It exercised five existing MCP operations with Codex, covering workflow list and read, edits, compilation and export. All nine handlers were already present in the shared browser dispatcher. This milestone added researcher-approved transfer of the same connection to a newly created canvas, corrected catalog output types and selection handling, and exercised every core handler through the installed Codex MCP client.

The acceptance run used one native Codex session and a production build of the GUI served on loopback. Playwright performed the researcher’s approval, visual inspection and independent manual build. At revision 2, the MCP workflow had a plain input named **T1**, an FSL BET step and one selected output. The test advanced the live canvas to revision 3 with `frac=0.7` before validating, compiling and downloading revision 2. The exported snapshot, CWL, and job all retained the requested revision.

| MCP operation | Observed result | Verification |
| --- | --- | --- |
| `nibuild_list_tools` | Searching for `BET` returned the stable `bet` ID in package `fsl` and the active catalog version. | Real Codex |
| `nibuild_get_tool` | All BET input and output names and types matched the wrapper, including nullable and record types. `frac` reported bounds [0, 1], and `brain_mask` required `mask`. A second lookup returned the declared integer default of 5000 for `randomise.num_perm`. | Real Codex and wrapper comparison |
| `nibuild_list_workflows` | Listed only the original canvas before approval and only the new canvas after the switch, using the same authenticated client. | Real Codex |
| `nibuild_get_workflow` | Read the empty revision 1 graph, the wired and configured revision 2 graph, and the different live head. A nonexistent revision returned `REVISION_NOT_FOUND`. | Real Codex |
| `nibuild_create_workflow` | Created **T1 brain extraction** at revision 1 and left the original canvas intact. Its ID became readable after the researcher clicked **Switch agent to T1 brain extraction**. | Real Codex and Chromium GUI |
| `nibuild_apply_edits` | One five-operation batch added T1 and BET, wired `data → input`, set `output="brain"` and `frac=0.5`, and selected `brain_extraction`. It committed revision 2. The visible Output editor showed exactly that one selection. | Real Codex and Chromium GUI |
| `nibuild_validate_workflow` | Empty revision 1 returned `isError=false` and `valid=false`. Revision 2 was valid with a single runtime file input named `input`. | Real Codex |
| `nibuild_compile_workflow` | Returned `extract → bet`. The only workflow output came from `bet/brain_extraction`, and job YAML retained `output="brain"` and `frac=0.5`. Parsed CWL and job inputs matched the independent GUI workflow. | Real Codex and GUI comparison |
| `nibuild_export_crate` | Returned the workflow, revision 2 and artifact ID. The downloaded ZIP matched the receipt's byte count and SHA-256. Both independent archives passed `cwltool --validate` with the unmodified relative `../cwl/fsl/bet.cwl` reference. | Real Codex, Chromium downloads and cwltool |

A separate [fault-injection test](../utils/authoring_tests/test_fault_recovery.mjs) used an HTTP protocol client, two real OAuth grants, two Chromium tabs and the production browser store. A bad fourth edit returned a located `UNKNOWN_PORT` finding and left revision 1 unchanged. Suppressing the reply **after commit**, disconnecting, then pairing again returned the original revision-2 receipt on exact replay with revision 3 live. Reusing the ID with a changed payload returned `REQUEST_ID_REUSED`. A stale writer received `REVISION_CONFLICT` and the current revision. Closing a tab **before commit** left neither an edit nor a receipt. Requests for another pairing's current or historical workflow were denied. A write pending during an approved scope switch reached neither canvas.

All nine requested tools were checked with the real Codex MCP client. The tests did not invoke a paid model turn, execute FSL, test a public deployment, or repeat the entire nine-tool scenario in Claude Code.

## Additional integration checks

| Check | Client or test boundary | Observed result |
| --- | --- | --- |
| Codex pairing and live editing | Installed Codex 0.155.1, driven through its app-server, with a real Chromium canvas and development relay | Native registration, PKCE login, browser confirmation, callback and tool discovery succeeded. Its MCP tool calls used protocol revision `2025-06-18`. It read the authorized workspace and added BET without a refresh. The GUI then changed `frac` to `0.62`. Codex read the new value, received `REVISION_CONFLICT` with the new head on a stale write and recovered the original receipt on identical replay. No model turn was needed. |
| Export equivalence | Same real Codex session plus a separate browser context where Playwright operated the GUI | Both built BET with a wired input and matching settings. Parsed CWL, selected outputs and job inputs matched. The browser download matched the agent's SHA-256 receipt. Both extracted workflows passed `cwltool --validate` using the CWL files inside their own ZIPs. |
| Claude Code OAuth | Installed Claude Code 2.1.170, isolated profile, real niBuild tab and relay | With only the URL configured, Claude Code registered its client, initiated PKCE, received its loopback callback after GUI approval and discovered all 20 tools. |
| Claude Code tool call | Same installed CLI, real relay, test responder for the paired tab and deterministic local Messages endpoint | The CLI discovered and invoked `nibuild_get_workflow`, consumed the returned snapshot and completed a turn. Its tool call used `2025-11-25`. This check used a fixture to choose the tool and did not run the full GUI editing scenario in Claude Code. |
| Two grants, no grant, revocation, missing or expired poll, OAuth scope | HTTP protocol client and separate official Python MCP SDK integration | Unauthenticated access failed. Calls reached only the paired tab, wrong-tab responses were rejected, offline delivery had a bounded error, and disconnect invalidated credentials and outstanding calls. A separate browser test exercised the actual consent form. |
| Competing writers, tab closure and response loss | Chromium tabs and the production IndexedDB store and browser dispatcher | Only one writer committed from the same base. Closing a tab before its transaction committed left no edit or receipt. Reopening and replaying an already committed request returned its original revision. GUI editing and reload worked without a relay. |
| BIDS, templates, pipelines and saved custom nodes | Browser, domain, Python resolver and CWL tests | Scoped BIDS inventories returned metadata, including previews. Two dataset roots, directory inputs, escaped labels and a standard template resolved from one downloaded crate. A nested selected output survived export. Missing template assets failed explicitly. Pinned custom copies, collapsed/expanded pipeline data and diagnostics survived graph conversion. |
| Compiler regression | Production compiler and the nine existing workflow fixtures | All nine matched the reference compiler output and all nine passed the repository's CWL validation suite. |

## Re-run after merging the features branch

The features branch removed Docker execution from the crate, moved the Output node's choices from a dialog to the sidebar, and added editing of pipeline steps. After that merge the editor compiles with its own compiler again, while the API and MCP keep the validating path. Both use one crate builder. The checks below ran on December 11, 2026 against a loopback development server and relay, with an installed Chrome driven through `playwright-core`.

| Check | Result |
| --- | --- |
| `test_domain.mjs`, `test_arguments.mjs`, `test_bids_resolver.py` | Passed. `test_domain.mjs` gained cases for pipeline steps kept on a canvas written back from a revision, unwrapped steps read by exact ID, several Output nodes, exact `select_outputs`, and a custom instance's nested output in both compilers. |
| `relay/test.mjs`, `relay/consent-browser.test.mjs` | Passed. The optional Python SDK and Claude Code cases in `relay/test.mjs` were skipped. |
| `test_revisions.mjs`, `test_browser_scope.mjs`, `test_canvas_revisions.mjs`, `test_fault_recovery.mjs` | Passed. |
| `test_browser_templates.mjs`, `test_browser_bids.mjs`, `test_browser_crates.mjs`, `test_browser_outputs.mjs` | Passed. The GUI crate from the editor's compiler and the API crate matched in CWL and job, and both passed `cwltool --validate`. |
| `test_workflow_generation.sh` | All nine fixtures generated and passed `cwltool --validate`. |
| `test_codex_canvas.mjs` with `milestone2_bet.mjs`, `relay/claude-consent.test.mjs` | Not re-run. `milestone2_bet.mjs` was updated for the sidebar Output panel without being executed. |

The tests changed in three places. The Output node's choices are opened through the sidebar **Parameters** tab, where each click is saved at once. The BIDS test calls `resolve_bids.py` and `cwltool --validate` directly, because the crate no longer has `run.sh`. Waits for the Parameters editor's save look for **Up to date**, because the editor no longer shows **Saved to workflow**.

## Reproduce

Use the [development relay instructions](../relay/README.md). The GUI defaults to `http://127.0.0.1:5173/niBuild/` for the tests and the relay to `http://127.0.0.1:7345`. Set `NIBUILD_URL` and `NIBUILD_TEST_RELAY` for other ports and update the server origin allowlist accordingly. Local verification requires Node, Playwright/Chromium, Python, and `cwltool`. The client checks additionally require the relevant installed CLI. These are developer test dependencies.

```sh
node utils/authoring_tests/test_domain.mjs
node utils/authoring_tests/test_arguments.mjs
python3 utils/authoring_tests/test_bids_resolver.py
node --test relay/test.mjs
node utils/authoring_tests/test_revisions.mjs
node utils/authoring_tests/test_browser_scope.mjs
node utils/authoring_tests/test_canvas_revisions.mjs
node utils/authoring_tests/test_browser_templates.mjs
node utils/authoring_tests/test_browser_bids.mjs
node utils/authoring_tests/test_browser_crates.mjs
node utils/authoring_tests/test_browser_outputs.mjs
node utils/authoring_tests/test_fault_recovery.mjs
node utils/authoring_tests/test_codex_canvas.mjs
NIBUILD_CLAUDE_CONSENT=1 node --test relay/claude-consent.test.mjs
bash utils/workflow_tests/test_workflow_generation.sh
```

Set `NIBUILD_SMOKE_ONLY=1` to run only the original Codex smoke check. Set `NIBUILD_TEST_EVIDENCE_DIR` to keep the downloaded Milestone 2 ZIP and its JSON receipt after the full Codex check.

Set `PLAYWRIGHT_MODULE` to a Playwright installation outside the repository if needed. Without a Playwright-managed Chromium, set `CHROME_BIN` to an installed Chrome for the tests that launch their own browser, and `CDP_URL` to a running Chrome's debugging address for the tests that use `utils/radial_tests/browser.mjs`. Set `MCP_TEST_CLAUDE` and `MCP_TEST_PYTHON` to the CLI and SDK-enabled interpreter to enable those optional relay tests. See the [relay test notes](../relay/README.md) for the consent test and Chrome executable options. For a local wire observation, start the relay with `node --require ./relay/trace-test-protocol.cjs relay/server.mjs`. Its test observer reports only the protocol revision of completed tool calls.

## Boundaries

The checks above ran while fMRIPrep was a pipeline node that could expand into its steps. That node is gone: fMRIPrep is an ordinary tool node that runs its container once. The node kinds `pipeline` and `pipeline_gap`, the `expand_pipeline` edit and the tools `list_pipelines` and `get_pipeline` no longer exist, so the API had 18 tools where the reports above count 20 (`get_execution_options` has since made it 19), and their pipeline results describe behaviour that was removed. The [API guide](api-and-mcp.md#editable-graph) says how a stored pipeline node is read now. Validation prevents exporting invalid CWL through the API and MCP. The editor's **Generate** button does not run that validation. The deployment currently serves grants from one relay process. A relay restart requires fresh pairing. A browser closing after commit can lose a reply, which is why mutations require stable request IDs.
