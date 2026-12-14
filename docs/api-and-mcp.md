# niBuild browser authoring API and MCP

A researcher pairs an open niBuild workspace with an MCP client, then watches agent edits appear on the canvas. The tab owns the graph, revision history, catalog, compiler and downloadable archives. The hosted relay authenticates the client and forwards tool calls. The researcher needs a browser and their existing MCP client. There is no niBuild client installation, execution service or experiment harness.

## Connect a researcher

1. Open or create the target **workspace** in niBuild. Choose **Pair agent → Generate pairing code**. The panel displays the deployment's stable MCP URL and a single-use code valid for ten minutes.
2. Register that URL once in your client. For Codex, run `codex mcp add nibuild --url <MCP-URL>`, then `codex mcp login nibuild`. For Claude Code, run `claude mcp add --transport http nibuild <MCP-URL>`, open `/mcp`, select niBuild and authenticate. [Codex setup](https://developers.openai.com/codex/mcp) · [Claude Code setup](https://code.claude.com/docs/en/mcp)
3. Enter the code on the relay consent page. Return to the niBuild tab, verify the workspace and the client's displayed name and callback host, and choose **Allow access**. A client supplies its own display name. Keep the tab open. The URL alone grants no access.
4. Try “Read this workspace, add FSL BET with frac 0.42, and show me which inputs I still need.” Open BET in the canvas to review or change its settings. After requesting export, click the download link in **Agent access**.

**Disconnect** revokes the grant. Manually opening another workspace, leaving for the manager, or closing the tab ends the browser connection. Editor panels belonging to the same workspace retain it. To continue on a workflow that this client just created, use the explicit **Switch agent to** action described below. The GUI and its local revision store remain usable with the relay offline. Clearing browser site data removes local history and receipts. Keep downloaded copies of important work.

## Three interfaces

| Interface | Contract and trust boundary |
| --- | --- |
| In-browser JavaScript | Once the canvas catalog is ready, `await window.niBuild.call(toolName, arguments)` returns a structured object, including `{error}` on failure. Local code runs with the origin's access to this browser's workspaces. No network connection is required for edits. The compiler needs its catalog and export needs access to the GUI's bundled assets. |
| Public MCP server | `POST /mcp` on the deployment's relay origin implements Streamable HTTP with OAuth authorization code, PKCE S256, and client registration. Authenticated `tools/list` publishes self-contained input and output schemas. `tools/call` returns the same payload as the browser API, in both `structuredContent` and a JSON text block. The `isError` flag is true for a tool failure. |
| Internal browser bridge | The tab obtains a browser-only bearer from `POST /bridge/pair`, long-polls `GET /bridge/poll`, confirms or denies consent via `POST /bridge/confirm`, and posts results to `POST /bridge/result`. `DELETE /bridge/pair` revokes. Only configured GUI origins may make these calls. The MCP client never receives the browser bearer. |

The [HTTP OpenAPI contract](api-v1.openapi.yaml) covers the actual transport, OAuth, health and bridge routes. The [tool manifest](../src/authoring/contracts.json) defines arguments, results, graph types and edits. [Transport implementation and deployment settings](../relay/README.md) document protocol negotiation, callback registration and timing. No workflow REST routes are exposed.

## Tool surface and scope

Names below omit the common `nibuild_` prefix. All remote tools require a live grant. Use the IDs returned by discovery. Tool-port types preserve the CWL structure, including nullable unions, arrays and records. A parameter has a `default` field only when the wrapper declares a CWL default. For example, BET declares a nullable `frac` with annotated bounds of 0 to 1 and does not declare a CWL default.

| Tool | Arguments and result | Remote scope |
| --- | --- | --- |
| `list_tools` / `get_tool` | Optional search query or required `toolId`. Returns tool IDs, CWL types, ports, defaults and container metadata. | Current tab's catalog |
| `list_templates` / `get_template` | List references or inspect `templateId`, filename, availability, citation and license. | Current tab's catalog |
| `get_execution_options` | Optional search `query` for the Toil options. Returns every execution setting with what its value has to be, the options of the Toil release that an exported crate installs, and what a step runs with when nothing gives a value (1 core, 4 GB). See [Execution settings](#execution-settings). | Current tab's catalog |
| `list_bids_datasets` / `register_bids_dataset` | List visible roots and inventories. Register a listed `rootId` with `relativePath: "."`. No server path or filesystem traversal. | BIDS nodes embedded in the paired graph and folders explicitly selected in **Share additional inputs** |
| `get_bids_inventory` / `preview_bids` | Inspect or page through a `datasetId`. Preview named selections to obtain counts, relative paths and diagnostics. Set `includeStructure` to copy the serializable editor inventory into a node. | Same visible datasets |
| `list_custom_nodes` / `get_custom_node` | List shared definition summaries or read a shared `workflowId` at its exact `revision`. | Read-only copies of saved custom definitions explicitly selected in the pairing panel |
| `list_workflows` / `get_workflow` | Optional kind filter. Read the paired ID at its head or at a specific revision: the summary, the graph and the `execution` settings. | Only the paired workspace |
| `create_workflow` | Supply a fresh `workflowId`, name, catalog version, optional kind, notes and graph. Creates revision 1 and returns its summary. | Creates a background workspace. The original stays active until the researcher chooses **Switch agent to** in the pairing panel. That action moves the existing connection to the new workspace. |
| `get_node_ports` | Read effective input/output names, types, occupancy and scatter state for a `nodeId` at `revision`. | Paired workspace |
| `apply_edits` | Supply `workflowId`, `baseRevision`, unique `requestId` and ordered `operations`. Returns the committed summary. | Paired workspace |
| `validate_workflow` | Supply `workflowId` and `revision`. Returns `valid`, located issues and unsupplied runtime inputs. Validation that finds errors is a successful tool call. | Paired workspace |
| `compile_workflow` | Same revision arguments. Returns parsed CWL, job YAML text, qualified step IDs and input bindings. | Paired workspace |
| `export_crate` | Same revision arguments. Makes a ZIP downloadable in the tab and returns workflow/revision/build IDs, `artifactId`, filename, media type, byte count and SHA-256. | Paired workspace |

### Creating a workflow during a pairing

1. Call `nibuild_create_workflow` with a fresh ID and the version returned by `nibuild_list_tools`. A successful create returns the new workflow at revision 1. The researcher sees the new workspace and a **Switch agent to <workflow name>** button. The original canvas and its graph remain intact.
2. Until the researcher presses that button, `nibuild_list_workflows` still lists only the original canvas. Reads, edits, validation, compilation and export of the new ID return `FORBIDDEN`.
3. Pressing **Switch agent to** opens the new canvas and moves the existing OAuth connection to it. List again to confirm the new ID. The previous workspace immediately leaves scope. Additional BIDS folder grants and shared custom definitions must be explicitly shared again on the new canvas. Pending work on the old canvas cannot be retargeted. A transaction that already committed there remains in that canvas's history.
4. The researcher can ignore the offer and continue on the original canvas. After a disconnect, ordinary navigation, or loss of the offer, open the desired canvas and pair again. Redeeming an identical creation receipt does not grant access or issue a new transfer offer.

A client cannot read a different workflow by supplying its ID in a tool call. Sharing a definition grants the immutable copy chosen by the researcher. It does not grant edits or discovery of other revisions. Creating an existing ID requires an identical create request from its original owner for an idempotent replay. Changing an existing instance or its parent does not modify the saved definition.

## Editable graph

A snapshot contains `schemaVersion: 1`, a workflow summary, an ordered graph and the workflow's `execution` settings. The summary carries the identity, name, kind, notes, revision and catalog/builder versions. Tool IDs are the GUI registry keys, such as `bet`. Node IDs belong to their enclosing graph. Ports use the exact names from the catalog or `get_node_ports`.

| Node kind | How to author it |
| --- | --- |
| `tool` | Set `toolId`, named parameters, container version, scatter inputs/method, link merge, operation order, expressions or a condition, and the cores and memory that its step asks for (`resources`). GUI coordinates, label and notes are editable. |
| `input`, `output` | Place the GUI's input marker or output selector. Preserve partial wires and the Output node's explicit selections. |
| `bids` | Supply the dataset identity, optional inventory and a map of named selections. Select datatype, suffix, subjects, sessions and optional task/run/acquisition, paired events and sidecar extraction. An empty node can be saved for later selection. Inspect its actual ports before wiring, including whole-directory and selection outputs. |
| `template` | Pick a registered template ID. Its file port can feed a tool, including a qualified input on a custom instance. The crate stages one copy per template. |
| `custom` | Store a display name, pinned source ID/revision/catalog version, and a copy of the effective graph. Internal node IDs are scoped to the instance. Use qualified ports such as `brain/input` and `register/registered_image`. Nested instances, BIDS nodes and templates retain their editable structure. |

Use `graph.edges` to preserve canvas wires and their ordered port mappings, including an empty or unfinished wire. For a fully mapped graph, the shorter `connections` form accepts source and target `{nodeId, port}` pairs. A graph stores one of these forms. `outputs: null` uses GUI output defaults. An explicit output list restricts exported outputs. If the graph has an Output node, keep per-output choices on that node. An output of a step inside a custom instance uses its qualified port name, in the editor's Output panel as well.

A graph can hold several Output nodes. Every Output node with saved choices counts and their choices are combined. When the same output is listed in more than one, the later node decides. `select_outputs` writes the requested list to the first Output node that has choices, or to the first Output node, and clears the choices of the others, so the workflow exports exactly that list. `outputs: null` returns all of them to the defaults.

fMRIPrep and MRIQC are ordinary `tool` nodes (`toolId` `fmriprep` and `mriqc`). Each is one step that runs the pipeline's own container once. Earlier builds gave fMRIPrep a `pipeline` node that could expand into one node per step. The node kinds `pipeline` and `pipeline_gap`, the `expand_pipeline` edit and the `list_pipelines` / `get_pipeline` tools no longer exist. A request that uses one of the node kinds or the edit is rejected with `UNSUPPORTED_FEATURE`, and the two tool names are unknown tools.

A revision that an earlier build stored is converted when it is read, so `get_workflow` returns it in today's form:

- A `pipeline` node reads as an `fmriprep` tool node with the same ID, position and notes. Its options become parameters where fMRIPrep has a flag for them: `output_spaces`, `cifti_output`, `fs_no_reconall` (FreeSurfer off), `skull_strip_t1w` and `ignore: [slicetiming]` (slice timing off). An option left at its default sets nothing, and `use_msmsulc`, `sdc_method` and `have_t2w` are dropped.
- The steps of an expanded pipeline (IDs of the form `<pipeline node ID>__<step ID>`) read as one `fmriprep` tool node with the pipeline node's ID. Changes made to single steps are dropped.
- A wire stays when it names a port of the `fmriprep` tool. A wire to the port of a step is dropped, and its connection stays without wires. Output selections that name a step are dropped.

The stored revision itself is unchanged. The next edit builds on the converted graph.

Batches support `put_node`, `remove_node`, `set_parameters` (values and unset keys), `put_edge`, `remove_edge`, `connect`, `disconnect`, `select_outputs`, `set_metadata`, `set_execution` and `replace_graph`. `set_parameters` changes parameter values only. Use a full node replacement (`put_node`) for everything else that a node holds: BIDS selections, template identity, custom internals, scatter, conditions, expressions, the container version or a step's `resources`. IDB writes the new head, immutable revision and request receipt together. Object key order does not affect request equality. Array order does. A no-op can have a receipt at the same revision.

### Execution settings

How an exported workflow is run is part of the workflow. A client can set everything that the editor's **Execution** tab offers, in two places.

**The cores and memory of one step** are `resources` on its `tool` node, also on a tool node inside a custom node's `graph`: `{"cores": 4, "memoryGB": 8}`. `cores` is a whole number from 1 to 1024 and `memoryGB` a number of gigabytes above 0. Either can be left out. They are sent with the node (`put_node`, `replace_graph`, or the graph of `create_workflow`), and a node that is put without `resources` has none.

**Everything else** is the workflow's `execution` object, written by the batch operation `{"op": "set_execution", "execution": {...}}`. The operation carries the complete object and replaces the stored one: a setting that is left out is no longer set, and `{}` clears them all. To change one setting, read `execution` with `get_workflow`, change it and send the whole object back. `create_workflow` takes no `execution`: create the workflow, then set it.

| Setting | Value |
| --- | --- |
| `stepCores`, `stepMemoryGB` | The cores and the memory in gigabytes of every step whose node and whose tool file give none. |
| `partition`, `account`, `stepTime` | The Slurm partition, the account and the time limit (`HH:MM:SS`) of each step job. |
| `resultsDir` | The folder that results are written to. `results` inside the unpacked crate when not set. |
| `onUnfinishedRun` | What `run_workflow.sh` does when it finds a run that did not finish: `ask` (stop and ask, the default), `restart` or `fresh`. |
| `setup` | Shell lines that run before the workflow, as one text. |
| `env` | Environment variables exported before the workflow: `[{"name": "TMPDIR", "value": "/scratch/$USER"}]`. |
| `toilOptions` | Options of `toil-cwl-runner`: `[{"flag": "--retryCount", "value": "2"}, {"flag": "--stats", "value": true}]`. `value` is `true` for an option that takes none. |
| `extraArgs` | More arguments for `toil-cwl-runner` on one line, quoted as on a command line. |

`get_execution_options` returns this list with what each value has to be, the Toil options by name (group, whether an option is a `switch`, a `choice` with its `choices`, or takes a `value`, and its help text; `query` filters them), and the `baseline` that a step runs with when nothing gives a value.

`get_workflow` returns the settings as they are stored, which is one spelling for each: `5:30:00` reads back as `05:30:00`, a choice in Toil's own capitals, and `onUnfinishedRun: "ask"` as not set. A workflow with nothing set has `execution: {}`, and so does a revision that was stored before these settings were recorded.

A value that cannot be used is never left out quietly. The request is rejected with `INVALID_REQUEST` and one issue for each problem, with the code `INVALID_RESOURCES` or `INVALID_EXECUTION_SETTING`. Its `path` is a JSON Pointer to the value in the arguments, such as `/operations/0/execution/env/1/name` or `/operations/2/node/graph/nodes/0/resources/cores`, and its `message` says what is expected there. An issue about a node also names it in `nodeId`, and in `nodePath` when the node is inside a custom node.

The settings belong to a revision as its graph does. A change made by a client shows in the open Execution tab and in the Changes tab without a reload. A batch that changes the settings, the name or the notes and leaves the graph alone does not redraw the canvas, and the researcher keeps their undo steps. A change made in the tab is in the next revision, and `compile_workflow` and `export_crate` write the step requests and `run_workflow.sh` from the settings of the revision they are given, as the editor's own export does from the workspace.

Setup commands, environment variables, the results folder, Toil option values and extra arguments that a client sets are written into `run_workflow.sh` and take effect on the user's machine when that script is run, including any `$(command)` inside a value, and reviewing them before a run is the user's responsibility. The Execution tab shows them, the Changes tab lists what differs from the saved workflow, and `workflow_summary.md` in the crate lists them all.

## Conflicts, delivery and export

- On `REVISION_CONFLICT`, read the current workflow, reconcile changes and submit a new request ID against the returned `currentRevision`. Reusing an ID with different content returns `REQUEST_ID_REUSED`. Replaying the identical request returns its original summary even if later edits committed.
- No live poll, revoked access, and expired calls never cause the relay to reroute or queue edits. A missing result can mean the tab committed just before losing the response. Read the head or replay the exact request in a newly authorized session. Check authorization separately from `SERVICE_UNAVAILABLE`. A revoked bearer receives HTTP 401.
- An edit that fails at operation `i` returns `error.issues[].operationIndex` (zero-based) with the applicable node, edge or port. Earlier operations in that batch have no effect and a failed batch does not consume its request ID. For example, a bad connection can return `INVALID_GRAPH` with a located `UNKNOWN_PORT` issue. A schema-invalid request returns `INVALID_REQUEST` before execution. Argument issues carry a JSON Pointer in `path` and, for a particular batch operation, its `operationIndex`. Step `resources` and `execution` settings that cannot be used are answered this way, one issue per problem ([Execution settings](#execution-settings)).
- Validation findings are data. An empty draft returns `valid: false`, including an `EMPTY_WORKFLOW` finding, with MCP `isError: false`. A rejected request returns `{error: {code, message, ...}}` with `isError: true`. `get_workflow`, `validate_workflow`, `compile_workflow` and `export_crate` all return `REVISION_NOT_FOUND` for a missing revision of an authorized workflow. Supplying an old revision reads that exact snapshot, even after the canvas advances.
- Compile and export reject invalid graphs with `VALIDATION_FAILED` and findings. A user can save an incomplete draft. A missing wrapper, unknown port or unsupported graph feature must remain visible to the caller. Historical reads remain useful if a newer GUI build cannot compile an older revision.
- The editor's **Generate** button and CWL preview build the workflow with the editor's own compiler. It does not run the validation above. `compile_workflow` and `export_crate` use the validating path. The nine regression fixtures give the same CWL on both paths, and the BET example gives the same CWL and job. Both exports stop with an error when a tool wrapper or a template file cannot be fetched.
- The archive includes the compiled workflow and job under `workflows/`, actual CWL wrappers, RO-Crate metadata, and required template/BIDS support files. Its one execution helper is `run_workflow.sh`. On first use it installs Python and a pinned Toil into `~/niBuild` (the versions are in the crate's `toil-constraints.txt`) and fetches the tool images as Singularity files. It then runs the workflow with Toil and Singularity or Apptainer: each step as a Slurm job, or everything on one machine with `--local`. The crate's `README.md` lists its options. Docker files and scheduler job scripts are not exported. Every archive holds the canvas in `nibuild_workspace.json`, which the editor's crate import reads. MCP export additionally embeds the editable snapshot in `nibuild-workflow.json`. The download link is local to that tab and replaced by its next export. The receipt contains neither a file path nor an agent-accessible ZIP URL.
- A crate names each tool image by the build that its tag named when this copy of niBuild was built, for example `brainlife/fsl@sha256:…`, so that the workflow runs the same builds wherever it is run. An image whose build is not known keeps its tag, and the page shows a warning at export. `compile_workflow` returns the workflow as the crate of that revision holds it. `get_workflow` and the editor's CWL preview keep the tag that was picked.
- The relay and connected client can see workflow metadata, BIDS filenames, participant/sidecar metadata and prompts/results. Only grant data you are allowed to share. BIDS image bytes and exported ZIPs stay in the browser. The relay does not log pairing secrets, tool arguments, or results. Secure the proxy and any observability tools the same way.

### Run an exported crate with BIDS data

A BIDS node stores image groups under their original labels. `get_node_ports` returns the names to wire. The whole dataset uses `bids_directory`. For an image group named `bids_directory` or beginning with `selection/`, its port is `selection/` followed by the percent-encoded label. `compile_workflow.inputBindings` maps each connected node path and port to a unique CWL input. This lets two datasets use the same group names.

The crate has no wrapper script that takes dataset roots. Fill in the job file with the bundled resolver, then run the workflow. For a single BIDS node:

```sh
python3 resolve_bids.py --bids-dir /data/study --query bids_query.json --job workflows/<name>_job.yml
bash run_workflow.sh
```

For multiple nodes, read the `slot`, `nodePath`, `queryFile` and `bindings` entries in `bids_manifest.json`. Pass each slot once, for example `--bids-dir dataset_1=/data/baseline --bids-dir dataset_2=/data/followup`. Use the same directory twice when two nodes refer to one dataset. In such a crate `bids_query.json` is a copy of the manifest, so the same `--query` works. `run_workflow.sh` runs `workflows/<name>_job.yml`, which the resolver updates in place. With `--output FILE` (and `--relative-to DIR` for paths relative to that file's folder) it leaves the job file as it is and writes another one, for a CWL runner that you start yourself. Give dataset paths that the compute nodes can read.

The resolver fills wired image arrays and whole-directory inputs. Paired events and requested first-match sidecar values can fill declared CWL inputs with the corresponding companion names. Conflicting assignments stop resolution before the job is written. BIDS files are supplied by the researcher at execution time.

## A minimal authoring session

This example runs in the open tab. An MCP client uses the same names and arguments through `tools/call`. Select the intended workspace explicitly when the local API returns multiple entries.

```js
const call = window.niBuild.call;
const { items } = await call('nibuild_list_workflows', {});
const { workflowId, revision } = items.find(w => w.name === 'Anatomical preprocessing');
const edit = {
    workflowId,
    baseRevision: revision,
    requestId: crypto.randomUUID(),
    operations: [{
        op: 'put_node',
        node: { id: 'extract', kind: 'tool', toolId: 'bet', parameters: { output: 'brain', frac: 0.42 } },
    }],
};
const saved = await call('nibuild_apply_edits', edit);
if (saved.error) throw new Error(saved.error.message);
const at = { workflowId, revision: saved.revision };
const findings = await call('nibuild_validate_workflow', at);
if (findings.valid) {
    const receipt = await call('nibuild_export_crate', at);
    if (receipt.error) throw new Error(receipt.error.message);
}
```

## Example of wiring a saved registration node

This create request uses the effective graph of a saved custom definition. It sends selected T1 images to the internal BET step, supplies FLIRT with a bundled MNI reference, and wires the registered image to a second BET on the parent canvas. The catalog version is illustrative. The custom node stays collapsed when the researcher reopens the snapshot.

```json
{
  "workflowId": "registered-brains",
  "name": "Registered brains",
  "catalogVersion": "catalog-7",
  "graph": {
    "nodes": [
      {"id":"study","kind":"bids","selections":{"T1w":{"datatype":"anat","suffix":"T1w","subjects":"all","sessions":"all"}}},
      {"id":"mni","kind":"template","templateId":"mni152_t1_1mm"},
      {
        "id":"preprocess","kind":"custom","name":"Extract and register",
        "definition":{"workflowId":"extract-register","revision":1,"catalogVersion":"catalog-7"},
        "graph":{
          "nodes":[
            {"id":"brain","kind":"tool","toolId":"bet","parameters":{"frac":0.55,"output":"brain"}},
            {"id":"register","kind":"tool","toolId":"flirt"}
          ],
          "connections":[{"source":{"nodeId":"brain","port":"brain_extraction"},"target":{"nodeId":"register","port":"input"}}],
          "outputs":null
        }
      },
      {"id":"post","kind":"tool","toolId":"bet"}
    ],
    "connections":[
      {"source":{"nodeId":"study","port":"T1w"},"target":{"nodeId":"preprocess","port":"brain/input"}},
      {"source":{"nodeId":"mni","port":"mni152_t1_1mm"},"target":{"nodeId":"preprocess","port":"register/reference"}},
      {"source":{"nodeId":"preprocess","port":"register/registered_image"},"target":{"nodeId":"post","port":"input"}}
    ],
    "outputs":[{"nodeId":"post","port":"brain_extraction"}]
  }
}
```

The resulting CWL has three tool steps. The T1w collection scatters across the processing chain, while FLIRT's reference remains a single staged file. `inputBindings` identifies the dataset and template inputs, and `stepIds` identifies both internal tools and the outer BET. The runner still needs the selected images and the output basenames for FLIRT and the outer BET.


## Operational limits and test evidence

The relay accepts JSON bodies up to 4 MiB. Page BIDS inventory/preview requests for large studies and omit `includeStructure` when a summary suffices. Large graph snapshots can be inspected or exported directly in the browser. The GUI offers **Create editable copy** when a saved head belongs to a different build. This preserves the original revision history and lets the researcher explicitly adopt the current catalog. Until the copy is made, preview and export are off and canvas edits are reverted. In development the build identity is a fingerprint of the catalog and compiler sources taken when the dev server starts (see `vite.config.js`), so a restart after changing those files puts every existing workspace in this state.

See the [client verification report and regression commands](authoring-verification.md) for real Codex and Claude Code results, and protocol-client coverage.
