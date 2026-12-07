import { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'reactflow';

// The card is portaled out of the zoomed node, but stays anchored to it.
export default function RadialNodeInfo({ tip, children }) {
    const { iconRef, tooltipRef, updatePosition, pos, close } = tip;
    const viewport = useStore((state) => state.transform);
    useLayoutEffect(() => {
        const canvas = iconRef.current?.closest('.react-flow');
        if (!canvas) return;
        const align = () => updatePosition(canvas.getBoundingClientRect());
        align();
        const observer = new ResizeObserver(align);
        observer.observe(canvas);
        observer.observe(tooltipRef.current);
        return () => observer.disconnect();
    }, [viewport, iconRef, tooltipRef, updatePosition]);
    return createPortal(
        <div
            ref={tooltipRef}
            className="workflow-tooltip radial-tool-info"
            style={{ ...pos, transform: pos.width ? undefined : 'translateY(-50%)' }}
        >
            <button className="tooltip-close-btn" aria-label="Close tool information" onClick={close}>
                &times;
            </button>
            {children}
        </div>,
        document.body,
    );
}
