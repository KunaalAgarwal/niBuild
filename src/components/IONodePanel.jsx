import { useEffect, useLayoutEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'reactflow';
import { popupPosition } from './radial/geometry.js';
import '../styles/ioNodePanel.css';

function Editor({ anchorRef, onHide, label, notes, onSave }) {
    const [nameValue, setNameValue] = useState(label || '');
    const [notesValue, setNotesValue] = useState(notes || '');
    const [position, setPosition] = useState({ visibility: 'hidden' });
    const panelRef = useRef(null);
    const nameRef = useRef(null);
    const saveRef = useRef(onSave);
    saveRef.current = onSave;
    const closeRef = useRef(onHide);
    closeRef.current = onHide;
    const valuesRef = useRef({ name: nameValue, notes: notesValue, label });
    valuesRef.current = { name: nameValue, notes: notesValue, label };
    const viewport = useStore((state) => state.transform);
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
                Math.min(260, width - 16),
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
        nameRef.current?.focus();
        nameRef.current?.select();
        const dismiss = () => {
            const { name, notes: n, label: l } = valuesRef.current;
            saveRef.current({ label: name.trim() || l, notes: n });
            anchorRef.current?.closest('.react-flow__node')?.focus();
            closeRef.current();
        };
        const outside = (event) => {
            if (!panelRef.current?.contains(event.target) && !anchorRef.current?.contains(event.target)) dismiss();
        };
        const escape = (event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            event.preventDefault();
            dismiss();
        };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', escape, true);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', escape, true);
        };
    }, [anchorRef]);

    return createPortal(
        <div
            ref={panelRef}
            className="io-node-panel nodrag nowheel"
            role="dialog"
            aria-modal="false"
            aria-label="Node notes"
            style={position}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
        >
            <div className="io-node-fields">
                <label htmlFor={nameId}>Name</label>
                <input
                    ref={nameRef}
                    id={nameId}
                    value={nameValue}
                    onChange={(e) => setNameValue(e.target.value)}
                    placeholder="Node name"
                />
                <textarea
                    id={notesId}
                    aria-label="Notes"
                    rows={3}
                    value={notesValue}
                    onChange={(e) => setNotesValue(e.target.value)}
                    placeholder="Add notes"
                />
            </div>
        </div>,
        document.body,
    );
}

export default function IONodePanel({ show, ...props }) {
    return show ? <Editor {...props} /> : null;
}
