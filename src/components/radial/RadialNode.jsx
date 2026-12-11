import { useLayoutEffect, useRef, useState } from 'react';
import { Handle, Position, useStore } from 'reactflow';
import { popupPosition } from './geometry.js';

const badges = [
    ['scatter', 'Scatter', '↻'],
    ['gather', 'Gather', 'G'],
    ['when', 'Conditional', '?'],
    ['fx', 'Expression', 'fx'],
    ['notes', 'Notes', 'N'],
    ['warning', 'Validation warning', '!'],
];

// Only mounted for a truncated name. Keep the full text on canvas, including
// when the node is next to the top or side of the viewport.
function FullTitle({ title }) {
    const ref = useRef(null);
    const viewport = useStore((s) => s.transform);
    useLayoutEffect(() => {
        const el = ref.current,
            canvas = el.closest('.react-flow'),
            body = el.offsetParent;
        const align = () => {
            const frame = canvas.getBoundingClientRect(),
                node = body.getBoundingClientRect(),
                zoom = viewport[2];
            el.style.maxWidth = `${Math.min(240, frame.width - 8)}px`;
            const x = node.left - frame.left,
                y = node.top - frame.top;
            const anchor = {
                x: x + node.width / 2,
                y: y + node.height / 2,
                rx: node.width / 2 + 11 * zoom,
                ry: node.height / 2 + 11 * zoom,
            };
            const box = popupPosition(anchor, el.offsetWidth, el.offsetHeight, 'above', {
                w: frame.width,
                h: frame.height,
            });
            el.style.left = `${(box.left - x) / zoom}px`;
            el.style.top = `${(box.top - y) / zoom}px`;
        };
        align();
        const observer = new ResizeObserver(align);
        observer.observe(canvas);
        return () => observer.disconnect();
    }, [viewport, title]);
    return (
        <span ref={ref} className="radial-full-title" role="tooltip">
            {title}
        </span>
    );
}
// The outer React Flow node owns the original type color and selection state.
// The canvas overlay owns the ring and ports; hidden handles preserve RF geometry.
export default function RadialNode({
    data,
    className = '',
    flags = {},
    actions,
    summary,
    version,
    onDoubleClick,
    nodeRef,
}) {
    const zoom = useStore((s) => s.transform[2]);
    const [revealTitle, setRevealTitle] = useState(false);
    const labelRef = useRef(null);
    const title = data.displayLabel || data.label;
    const shown = badges.filter(([key]) => flags[key]);
    return (
        <div
            ref={nodeRef}
            className={`radial-node ${className}`}
            onDoubleClick={onDoubleClick}
            onMouseEnter={() => setRevealTitle(labelRef.current.scrollWidth > labelRef.current.clientWidth)}
            onMouseLeave={() => setRevealTitle(false)}
            style={{
                '--radial-inverse-zoom': Math.max(1, 0.5 / zoom),
                '--radial-actions-offset': `${11 + 8 / zoom}px`,
                '--radial-actions-bridge': `${11 * zoom + 9}px`,
            }}
        >
            <Handle type="target" position={Position.Left} />
            <Handle type="source" position={Position.Right} />
            {actions && (
                <div className="radial-tool-actions nodrag" onDoubleClick={(e) => e.stopPropagation()}>
                    {actions}
                </div>
            )}
            <div className="radial-node-content">
                <span className="node-label" ref={labelRef}>
                    {title}
                </span>
                {shown.length > 0 && (
                    <span className="radial-node-badges">
                        {shown.map(([key, label, symbol]) => (
                            <span key={key} className={`node-${key}-badge`} title={label} aria-label={label}>
                                {symbol}
                            </span>
                        ))}
                    </span>
                )}
                {summary && <span className="radial-node-summary">{summary}</span>}
                {version && (
                    <span className="radial-version" title={version} aria-label={`Docker tag ${version}`}>
                        :{version}
                    </span>
                )}
            </div>
            {revealTitle && <FullTitle title={title} />}
        </div>
    );
}
