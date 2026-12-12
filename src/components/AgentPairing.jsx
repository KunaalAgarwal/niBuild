import { useLayoutEffect, useRef, useState } from 'react';
import { browserAPI } from '../authoring/browserApi.js';
import { openBridge } from '../authoring/bridge.js';
import { parseBIDSDirectory } from '../utils/bidsParser.js';
import { CATALOG_VERSION } from '../authoring/version.js';
import '../styles/agentPairing.css';

const relay = new URL(import.meta.env.VITE_NIBUILD_RELAY_URL || window.location.origin).origin;

export default function AgentPairing({ authoring, workspaceId, workspaceName, ready, historical, onOpenWorkspace }) {
    const [open, setOpen] = useState(false);
    const [state, setState] = useState({ status: 'idle' });
    const [approval, setApproval] = useState(null);
    const [download, setDownload] = useState(null);
    const [definitions, setDefinitions] = useState([]);
    const [shared, setShared] = useState([]);
    const [datasets, setDatasets] = useState([]);
    const [message, setMessage] = useState('');
    const [copying, setCopying] = useState(false);
    const [created, setCreated] = useState([]);
    const transfer = useRef(null);
    const session = useRef(null),
        api = useRef(null),
        url = useRef(null);
    const grants = useRef({ sharedDefinitions: new Map(), grantedDatasets: new Map() });
    // A normal navigation revokes. Only the button for a newly created workspace
    // can carry this session across one exact navigation, and only in this tab.
    useLayoutEffect(() => {
        const keep =
            ready &&
            workspaceId &&
            transfer.current?.to === workspaceId &&
            transfer.current.session === session.current &&
            session.current;
        transfer.current = null;
        if (!keep) {
            session.current?.disconnect();
            session.current = null;
            setState({ status: 'idle' });
            setOpen(false);
        }
        setCreated([]);
        setDownload(null);
        setApproval(null);
        setShared([]);
        setDatasets([]);
        setDefinitions([]);
        setMessage(keep ? 'Agent access moved to this workspace. Additional inputs must be shared again.' : '');
        setCopying(false);
        const scope = new AbortController();
        const inputs = { sharedDefinitions: new Map(), grantedDatasets: new Map() };
        grants.current = inputs;
        if (!ready || !workspaceId) return;
        const config = {
            authoring,
            workspaceId,
            ...inputs,
            active: () => !scope.signal.aborted,
            onCreated(workflow) {
                setCreated((items) => [...items, workflow]);
                setOpen(true);
            },
            onDownload(blob, receipt, warnings) {
                if (url.current) URL.revokeObjectURL(url.current);
                url.current = URL.createObjectURL(blob);
                setDownload({ ...receipt, url: url.current });
                setOpen(true);
                setMessage(warnings.join(' '));
            },
        };
        function bind(scoped) {
            const call = browserAPI(config, scoped);
            return (name, args, { signal } = {}) =>
                call(name, args, { signal: signal ? AbortSignal.any([scope.signal, signal]) : scope.signal });
        }
        const local = { call: bind(false) };
        window.niBuild = local;
        api.current = bind(true);
        if (keep) {
            void authoring.listWorkflows({ kind: 'custom-node' }).then(
                ({ items }) => {
                    if (!scope.signal.aborted) setDefinitions(items);
                },
                (error) => {
                    if (!scope.signal.aborted) setMessage(error.message);
                },
            );
        }
        return () => {
            scope.abort(Object.assign(new Error('The active workspace changed.'), { code: 'SERVICE_UNAVAILABLE' }));
            api.current = null;
            if (window.niBuild === local) delete window.niBuild;
            if (url.current) URL.revokeObjectURL(url.current);
            url.current = null;
        };
    }, [authoring, workspaceId, ready]);
    useLayoutEffect(() => () => session.current?.disconnect(), []);
    function switchAgent(workflow) {
        if (!session.current || state.status !== 'connected' || !created.includes(workflow)) return;
        transfer.current = { session: session.current, to: workflow.workflowId };
        if (!onOpenWorkspace(workflow.workflowId)) {
            transfer.current = null;
            setMessage('This workspace is no longer open.');
        }
    }
    function disconnect() {
        session.current?.disconnect();
        session.current = null;
        setState({ status: 'idle' });
        transfer.current = null;
        setCreated([]);
        setApproval(null);
        setMessage('');
        grants.current.sharedDefinitions.clear();
        grants.current.grantedDatasets.clear();
        setShared([]);
        setDatasets([]);
    }
    function pair() {
        session.current?.disconnect();
        setApproval(null);
        setMessage('');
        setState({ status: 'starting' });
        const dispatch = (name, args, options) =>
            api.current?.(name, args, options) ?? {
                error: { code: 'SERVICE_UNAVAILABLE', message: 'The workspace is changing.' },
            };
        const bridge = openBridge(relay, dispatch, {
            onApproval(event) {
                if (bridge !== session.current) return;
                setApproval(event);
                setOpen(true);
            },
            onState(next) {
                if (bridge !== session.current) return;
                setState(next);
                if (next.status === 'error') {
                    setCreated([]);
                    setApproval(null);
                    grants.current.sharedDefinitions.clear();
                    grants.current.grantedDatasets.clear();
                    setShared([]);
                    setDatasets([]);
                }
            },
        });
        session.current = bridge;
    }
    async function toggle() {
        const inputs = grants.current;
        setOpen(!open);
        if (!open && ready) {
            try {
                const { items } = await authoring.listWorkflows({ kind: 'custom-node' });
                if (grants.current === inputs) setDefinitions(items);
            } catch (e) {
                setMessage(e.message);
            }
        }
    }
    async function shareDefinition(id, enabled) {
        const inputs = grants.current,
            connection = session.current;
        try {
            if (enabled) {
                const snapshot = await authoring.getWorkflow({ workflowId: id });
                if (inputs !== grants.current || connection !== session.current) return;
                inputs.sharedDefinitions.set(id, snapshot);
            } else grants.current.sharedDefinitions.delete(id);
            setShared([...grants.current.sharedDefinitions.keys()]);
        } catch (e) {
            setMessage(e.message);
        }
    }
    async function selectFolder(event) {
        const input = event.currentTarget,
            inputs = grants.current,
            connection = session.current;
        try {
            const result = await parseBIDSDirectory(input.files);
            if (inputs !== grants.current || connection !== session.current) return;
            if (result.errors.length) throw new Error(result.errors.join(' '));
            const structure = result.bidsStructure,
                datasetId = crypto.randomUUID();
            grants.current.grantedDatasets.set(datasetId, {
                datasetId,
                structure,
                datasetName: structure.datasetName,
                bidsVersion: structure.bidsVersion,
            });
            setDatasets([...grants.current.grantedDatasets.values()]);
            setMessage(result.warnings.join(' '));
        } catch (e) {
            setMessage(e.message);
        } finally {
            input.value = '';
        }
    }
    async function confirm(yes) {
        const event = approval;
        setApproval(null);
        try {
            await session.current.confirm(event.id, yes);
        } catch (e) {
            setMessage(e.message);
        }
    }
    async function copyHistorical() {
        if (copying) return;
        setCopying(true);
        try {
            const { workflow, graph } = await authoring.getWorkflow({ workflowId: workspaceId });
            // The copy holds the same graph, so its canvas keeps what this one
            // holds beyond the graph (a pipeline's edited steps, for one).
            const copy = await authoring.createWorkflow(
                {
                    workflowId: crypto.randomUUID(),
                    name: workflow.name + ' (copy)',
                    kind: workflow.kind,
                    notes: workflow.notes,
                    graph,
                    catalogVersion: CATALOG_VERSION,
                },
                { canvasFrom: workspaceId },
            );
            onOpenWorkspace(copy.workflowId);
        } catch (e) {
            setMessage(e.message);
            setOpen(true);
        } finally {
            setCopying(false);
        }
    }
    if (!workspaceId) return null;
    return (
        <aside className="agent-pairing" aria-label="Agent pairing">
            {historical && (
                <section className="agent-version-notice" role="status">
                    <p>
                        This workflow was saved with a different version of niBuild. Open a copy to edit it with this
                        build.
                    </p>
                    <button type="button" onClick={copyHistorical} disabled={copying}>
                        Create editable copy
                    </button>
                </section>
            )}
            <button
                type="button"
                className="canvas-bottom-btn collapsible agent-toggle"
                onClick={toggle}
                aria-expanded={open}
                disabled={!ready}
                title="Pair an AI agent to this workspace"
            >
                {state.status === 'connected' ? 'Agent connected' : 'Pair agent'}
            </button>
            {open && (
                <section className="agent-panel" aria-label="Pair this workspace">
                    <header>
                        <strong>Agent access</strong>
                        <button aria-label="Hide agent access" onClick={() => setOpen(false)}>
                            ×
                        </button>
                    </header>
                    <p>
                        Workspace <strong>{workspaceName}</strong>
                    </p>
                    <p>Use this MCP URL in Codex or Claude Code.</p>
                    <code>{relay}/mcp</code>
                    {state.status === 'waiting' && (
                        <p>
                            Enter <strong data-testid="pairing-code">{state.code}</strong> on the authorization page.
                            Expires at {new Date(state.expires).toLocaleTimeString()}.
                        </p>
                    )}
                    {approval && (
                        <div role="alert">
                            <p>
                                <strong>{approval.clientName}</strong> requests permission to read, edit and export this
                                workspace. Workflow metadata, including BIDS filenames and participant metadata, may
                                reach your agent.
                            </p>
                            <button onClick={() => confirm(true)}>Allow access</button>{' '}
                            <button onClick={() => confirm(false)}>Deny</button>
                        </div>
                    )}
                    {state.status === 'connected' && (
                        <p>
                            Connected client <strong>{state.clientName}</strong>
                        </p>
                    )}
                    {state.status === 'connected' &&
                        created.map((workflow) => (
                            <div key={workflow.workflowId}>
                                <p>
                                    Your agent created <strong>{workflow.name}</strong> in the background. Switching
                                    opens that canvas and moves agent access there. Your current canvas is preserved.
                                </p>
                                <button type="button" onClick={() => switchAgent(workflow)}>
                                    Switch agent to {workflow.name}
                                </button>{' '}
                                <button
                                    type="button"
                                    onClick={() => setCreated((items) => items.filter((item) => item !== workflow))}
                                >
                                    Stay here
                                </button>
                            </div>
                        ))}
                    {state.status === 'error' && <p role="alert">{state.message}</p>}
                    {state.status === 'idle' || state.status === 'error' ? (
                        <button onClick={pair}>Generate pairing code</button>
                    ) : (
                        <button onClick={disconnect}>Disconnect</button>
                    )}
                    <details>
                        <summary>Share additional inputs</summary>
                        <p>
                            BIDS metadata already on this canvas is included. You can also grant this pairing a BIDS
                            folder inventory or a read-only copy of a saved custom node.
                        </p>
                        <label>
                            BIDS folder <input type="file" webkitdirectory="" multiple onChange={selectFolder} />
                        </label>
                        {datasets.map((d) => (
                            <div key={d.datasetId}>{d.datasetName || d.datasetId}</div>
                        ))}
                        {definitions.map((d) => (
                            <label key={d.workflowId}>
                                <input
                                    type="checkbox"
                                    checked={shared.includes(d.workflowId)}
                                    onChange={(e) => shareDefinition(d.workflowId, e.target.checked)}
                                />{' '}
                                {d.name}
                            </label>
                        ))}
                    </details>
                    {download && (
                        <p>
                            <a href={download.url} download={download.fileName}>
                                Download {download.fileName}
                            </a>{' '}
                            · revision {download.revision}
                        </p>
                    )}
                    {message && <p role="status">{message}</p>}
                </section>
            )}
        </aside>
    );
}
