import { useState, useRef, useEffect, useCallback } from 'react';

import { popupPosition } from '../components/radial/geometry.js';

export function usePinnableTooltip() {
    const [show, setShow] = useState(false);
    const [pos, setPos] = useState({ top: 0, left: 0 });
    const iconRef = useRef(null);
    const tooltipRef = useRef(null);

    const updatePosition = useCallback((bounds) => {
        const icon = iconRef.current,
            tip = tooltipRef.current;
        if (!icon) return;
        const rect = icon.getBoundingClientRect();
        let next = { top: rect.top + rect.height / 2, left: rect.right + 10 };
        const node = icon.closest('.react-flow__node');
        if (bounds && tip && node) {
            const n = node.getBoundingClientRect(),
                zoom = n.width / node.offsetWidth;
            const anchor = {
                x: n.left - bounds.left + n.width / 2,
                y: n.top - bounds.top + n.height / 2,
                rx: n.width / 2 + 10 * zoom,
                ry: n.height / 2 + 10 * zoom,
            };
            const box = popupPosition(
                anchor,
                Math.min(320, bounds.width - 8),
                Math.min(tip.scrollHeight + 2, bounds.height - 8),
                'above',
                { w: bounds.width, h: bounds.height },
            );
            next = { left: bounds.left + box.left, top: bounds.top + box.top, width: box.width, maxHeight: box.height };
        }
        setPos((prev) =>
            prev.left === next.left &&
            prev.top === next.top &&
            prev.width === next.width &&
            prev.maxHeight === next.maxHeight
                ? prev
                : next,
        );
    }, []);
    const onClick = useCallback(
        (e) => {
            e.stopPropagation();
            setShow((prev) => {
                if (prev) return false;
                updatePosition();
                return true;
            });
        },
        [updatePosition],
    );

    const close = useCallback(() => setShow(false), []);

    useEffect(() => {
        if (!show) return;
        const handleClickOutside = (e) => {
            if (iconRef.current?.contains(e.target) || tooltipRef.current?.contains(e.target)) return;
            setShow(false);
        };
        document.addEventListener('mousedown', handleClickOutside, true);
        return () => document.removeEventListener('mousedown', handleClickOutside, true);
    }, [show]);

    return { show, pos, iconRef, tooltipRef, onClick, close, updatePosition };
}
