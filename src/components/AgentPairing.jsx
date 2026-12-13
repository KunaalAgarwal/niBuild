import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { browserAPI } from '../authoring/browserApi.js';
import { openBridge } from '../authoring/bridge.js';
import { CATALOG_VERSION } from '../authoring/version.js';
import '../styles/agentPairing.css';

const relay = new URL(import.meta.env.VITE_NIBUILD_RELAY_URL || window.location.origin).origin;

export default function AgentPairing({ authoring, workspaceId, ready, historical, onOpenWorkspace }) {
    const [open, setOpen] = useState(false);
    const [state, setState] = useState({ status: 'idle' });
    const [approval, setApproval] = useState(null);
    const [download, setDownload] = useState(null);
    const [message, setMessage] = useState('');
    const [copying, setCopying] = useState(false);
    const [created, setCreated] = useState([]);
    const transfer = useRef(null);
    const panelRef = useRef(null);
    const toggleRef = useRef(null);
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
        setMessage(keep ? 'Agent access moved to this workspace.' : '');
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
        void (async () => {
            try {
                const { items } = await authoring.listWorkflows({ kind: 'custom-node' });
                if (scope.signal.aborted) return;
                for (const item of items) {
                    const snapshot = await authoring.getWorkflow({ workflowId: item.workflowId });
                    if (scope.signal.aborted) return;
                    inputs.sharedDefinitions.set(item.workflowId, snapshot);
                }
            } catch (e) {
                if (!scope.signal.aborted) setMessage(e.message);
            }
        })();
        return () => {
            scope.abort(Object.assign(new Error('The active workspace changed.'), { code: 'SERVICE_UNAVAILABLE' }));
            api.current = null;
            if (window.niBuild === local) delete window.niBuild;
            if (url.current) URL.revokeObjectURL(url.current);
            url.current = null;
        };
    }, [authoring, workspaceId, ready]);
    useLayoutEffect(() => () => session.current?.disconnect(), []);
    useEffect(() => {
        if (!open) return;
        const handlePress = (event) => {
            if (panelRef.current?.contains(event.target) || toggleRef.current?.contains(event.target)) return;
            setOpen(false);
        };
        document.addEventListener('mousedown', handlePress, true);
        return () => document.removeEventListener('mousedown', handlePress, true);
    }, [open]);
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
                }
            },
        });
        session.current = bridge;
    }
    function toggle() {
        const opening = !open;
        setOpen(opening);
        if (opening && ready && (state.status === 'idle' || state.status === 'error')) pair();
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
                ref={toggleRef}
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
                <section ref={panelRef} className="agent-panel" aria-label="Pair this workspace">
                    <div className="tooltip-section agent-inline-row">
                        <span className="tooltip-label">MCP URL</span>
                        <code className="tooltip-text">{relay}/mcp</code>
                    </div>
                    {state.status === 'starting' && (
                        <div className="tooltip-section">
                            <span className="tooltip-text agent-status-text">Generating pairing code…</span>
                        </div>
                    )}
                    {state.status === 'waiting' && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Pairing code</span>
                            <span className="tooltip-text" data-testid="pairing-code">
                                {state.code}
                            </span>
                            <span className="agent-hint">
                                Enter on the authorization page · expires {new Date(state.expires).toLocaleTimeString()}
                            </span>
                        </div>
                    )}
                    {approval && (
                        <div className="tooltip-section" role="alert">
                            <span className="tooltip-label">Authorization request</span>
                            <span className="tooltip-text">
                                <strong>{approval.clientName}</strong> requests permission to read, edit and export this
                                workspace.
                            </span>
                            <div className="agent-actions">
                                <button onClick={() => confirm(true)}>Allow access</button>
                                <button onClick={() => confirm(false)}>Deny</button>
                            </div>
                        </div>
                    )}
                    {state.status === 'connected' && (
                        <div className="tooltip-section">
                            <span className="tooltip-label">Connected</span>
                            <span className="tooltip-text">{state.clientName}</span>
                        </div>
                    )}
                    {state.status === 'connected' &&
                        created.map((workflow) => (
                            <div key={workflow.workflowId} className="tooltip-section">
                                <span className="tooltip-text">
                                    Agent created <strong>{workflow.name}</strong>
                                </span>
                                <div className="agent-actions">
                                    <button type="button" onClick={() => switchAgent(workflow)}>
                                        Switch to {workflow.name}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setCreated((items) => items.filter((item) => item !== workflow))}
                                    >
                                        Stay here
                                    </button>
                                </div>
                            </div>
                        ))}
                    {state.status === 'error' && (
                        <div className="tooltip-section">
                            <span className="tooltip-text agent-error" role="alert">
                                {state.message}
                            </span>
                        </div>
                    )}
                    {state.status === 'connected' && (
                        <div className="tooltip-section">
                            <button onClick={disconnect}>Disconnect</button>
                        </div>
                    )}
                    {download && (
                        <div className="tooltip-section">
                            <a href={download.url} download={download.fileName}>
                                Download {download.fileName}
                            </a>{' '}
                            · revision {download.revision}
                        </div>
                    )}
                    {message && (
                        <div className="tooltip-section">
                            <span className="agent-hint" role="status">
                                {message}
                            </span>
                        </div>
                    )}
                </section>
            )}
        </aside>
    );
}
