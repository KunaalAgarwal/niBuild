import { useState, useRef, useEffect, useCallback } from 'react';

import { popupPosition } from '../components/radial/geometry.js';
import { TOOLTIP_WIDTH_STEP, WIDEST_TOOLTIP } from '../utils/tooltipPlacement.js';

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
            // The card has its usual width unless not all of its text shows then:
            // it is tried wider, which makes it shorter, and goes where the most
            // of its text shows. What still does not show is scrolled to.
            const view = { w: bounds.width, h: bounds.height };
            const tallest = bounds.height - 8;
            const widest = Math.min(WIDEST_TOOLTIP, bounds.width - 8);
            const textHeight = (cardWidth) => {
                tip.style.width = `${cardWidth}px`;
                return tip.scrollHeight + 2;
            };
            // Where a card of a width would go, and how much of its text would show there.
            const placed = (cardWidth) => {
                let needed = textHeight(cardWidth);
                const at = popupPosition(anchor, cardWidth, Math.min(needed, tallest), 'above', view);
                // Given less width than asked for, the text is taller than was measured.
                if (at.width < cardWidth) needed = textHeight(at.width);
                return { box: at, shown: Math.min(1, at.height / needed) };
            };
            tip.style.maxHeight = 'none';
            let cardWidth = Math.min(320, bounds.width - 8);
            let best = placed(cardWidth);
            while (best.shown < 1 && cardWidth < widest) {
                cardWidth = Math.min(cardWidth + TOOLTIP_WIDTH_STEP, widest);
                const wider = placed(cardWidth);
                if (wider.shown > best.shown) best = wider;
            }
            const { box } = best;
            // The card is left as it is styled below, whatever was tried above.
            tip.style.width = `${box.width}px`;
            tip.style.maxHeight = `${box.height}px`;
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
