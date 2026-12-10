import { useEffect, useLayoutEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'reactflow';
import { popupPosition } from './radial/geometry.js';
import '../styles/ioNodePanel.css';

// Portaled out of the zoomed canvas, like the node information popovers.
function Editor({ anchorRef, onHide, label, notes, onSave }) {
    const [nameValue, setNameValue] = useState(label || '');
    const [notesValue, setNotesValue] = useState(notes || '');
    const [position, setPosition] = useState({ visibility: 'hidden' });
    const panelRef = useRef(null);
    const nameRef = useRef(null);
    const closeRef = useRef(onHide);
    closeRef.current = onHide;
    const viewport = useStore((state) => state.transform);
    const titleId = useId();
    const nameId = useId();
    const notesId = useId();

    useLayoutEffect(() => {
        const anchor = anchorRef.current;
        const canvas = anchor?.closest('.react-flow');
        if (!canvas) return;
        const align = () => {
            const rect = anchor.getBoundingClientRect();
            const bounds = canvas.getBoundingClientRect();
            const left = Math.max(0, bounds.left);
            const top = Math.max(0, bounds.top);
            const width = Math.min(innerWidth, bounds.right) - left;
            const height = Math.min(innerHeight, bounds.bottom) - top;
            const box = popupPosition(
                {
                    x: rect.left + rect.width / 2 - left,
                    y: rect.top + rect.height / 2 - top,
                    rx: rect.width / 2 + 12,
                    ry: rect.height / 2 + 12,
                },
                Math.min(320, width - 16),
                Math.min(panelRef.current.scrollHeight + 2, height - 16),
                'above',
                { w: width, h: height },
            );
            setPosition({ left: left + box.left, top: top + box.top, width: box.width, maxHeight: box.height });
        };
        align();
        const observer = new ResizeObserver(align);
        observer.observe(canvas);
        observer.observe(panelRef.current);
        window.addEventListener('resize', align);
        window.addEventListener('scroll', align, true);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', align);
            window.removeEventListener('scroll', align, true);
        };
    }, [anchorRef, viewport]);

    useEffect(() => {
        const anchor = anchorRef.current?.closest('.react-flow__node');
        nameRef.current?.focus();
        nameRef.current?.select();
        const outside = (event) => {
            if (!panelRef.current?.contains(event.target) && !anchorRef.current?.contains(event.target))
                closeRef.current();
        };
        const escape = (event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            event.preventDefault();
            anchor?.focus();
            closeRef.current();
        };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', escape, true);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', escape, true);
        };
    }, [anchorRef]);

    const close = () => {
        anchorRef.current?.closest('.react-flow__node')?.focus();
        onHide();
    };
    return createPortal(
        <form
            ref={panelRef}
            className="io-node-panel nodrag nowheel"
            role="dialog"
            aria-modal="false"
            aria-labelledby={titleId}
            style={position}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
                e.preventDefault();
                onSave({ label: nameValue.trim() || label, notes: notesValue });
                close();
            }}
        >
            <header>
                <h2 id={titleId}>Node details</h2>
                <button type="button" aria-label="Close node details" onClick={close}>
                    ×
                </button>
            </header>
            <div className="io-node-fields">
                <label htmlFor={nameId}>Name</label>
                <input
                    ref={nameRef}
                    id={nameId}
                    value={nameValue}
                    onChange={(e) => setNameValue(e.target.value)}
                    placeholder="Node name"
                />
                <label htmlFor={notesId}>
                    Notes <span>Optional</span>
                </label>
                <textarea
                    id={notesId}
                    rows={4}
                    value={notesValue}
                    onChange={(e) => setNotesValue(e.target.value)}
                    placeholder="Add notes about this node…"
                />
            </div>
            <footer>
                <button type="button" onClick={close}>
                    Cancel
                </button>
                <button type="submit" className="io-node-save">
                    Save
                </button>
            </footer>
        </form>,
        document.body,
    );
}

export default function IONodePanel({ show, ...props }) {
    return show ? <Editor {...props} /> : null;
}
