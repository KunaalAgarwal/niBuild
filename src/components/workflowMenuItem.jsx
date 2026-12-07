import { useState, useRef, useEffect, useId, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import '../styles/workflowMenuItem.css';

const TOOLTIP_DELAY_MS = 250;

// Clicking an item pins its tooltip open until the next press anywhere. Only
// one tooltip can be pinned across the whole menu, and while one is, hovering
// the other items shows nothing, so the pinned item's id is shared by every
// item instead of living in one item's state.
let pinnedItemId = null;
const pinnedItemListeners = new Set();
const subscribeToPinnedItem = (listener) => {
    pinnedItemListeners.add(listener);
    return () => pinnedItemListeners.delete(listener);
};
const getPinnedItemId = () => pinnedItemId;
const setPinnedItemId = (id) => {
    if (pinnedItemId === id) return;
    pinnedItemId = id;
    pinnedItemListeners.forEach((listener) => listener());
};

function WorkflowMenuItem({ name, toolInfo, onDragStart, warningIcon }) {
    const itemId = useId();
    const pinnedId = useSyncExternalStore(subscribeToPinnedItem, getPinnedItemId);
    const isPinned = pinnedId === itemId;
    const [isHovered, setIsHovered] = useState(false);
    const [tooltipPos, setTooltipPos] = useState({ top: 0, left: 0 });
    const itemRef = useRef(null);
    const tooltipTimer = useRef(null);

    const placeTooltip = () => {
        if (!itemRef.current) return;
        const rect = itemRef.current.getBoundingClientRect();
        setTooltipPos({
            top: rect.top + rect.height / 2,
            left: rect.right + 10,
        });
    };

    const handleMouseEnter = () => {
        // A pinned tooltip stays the only one on screen.
        if (pinnedId !== null) return;
        placeTooltip();
        if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
        tooltipTimer.current = setTimeout(() => setIsHovered(true), TOOLTIP_DELAY_MS);
    };

    const handleMouseLeave = () => {
        if (tooltipTimer.current) {
            clearTimeout(tooltipTimer.current);
            tooltipTimer.current = null;
        }
        setIsHovered(false);
    };

    // Hides the tooltip whether it is up from hover or pinned. Runs on a second
    // click on the item and on drag start: the browser sends no mouse events
    // during a drag, so mouseleave never arrives, and a tooltip left up covers
    // the canvas beside the menu and rejects a drop that lands on it.
    const closeTooltip = () => {
        handleMouseLeave();
        if (isPinned) setPinnedItemId(null);
    };

    const handleClick = () => {
        if (!toolInfo) return;
        if (isPinned) {
            closeTooltip();
            return;
        }
        placeTooltip();
        setPinnedItemId(itemId);
    };

    // While pinned, a press anywhere but on this item closes the tooltip. A
    // press on the item itself is left to handleClick and to drag start.
    useEffect(() => {
        if (!isPinned) return;
        const handlePress = (event) => {
            if (!itemRef.current?.contains(event.target)) setPinnedItemId(null);
        };
        document.addEventListener('mousedown', handlePress, true);
        return () => document.removeEventListener('mousedown', handlePress, true);
    }, [isPinned]);

    // On unmount, cancel a pending tooltip timer and release the pin, which
    // would otherwise keep every other item's hover tooltip switched off.
    useEffect(
        () => () => {
            if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
            if (pinnedItemId === itemId) setPinnedItemId(null);
        },
        [itemId],
    );

    const handleDoubleClick = () => {
        if (toolInfo?.docUrl) {
            window.open(toolInfo.docUrl, '_blank', 'noopener,noreferrer');
        }
    };

    return (
        <div
            ref={itemRef}
            className="workflow-menu-item"
            draggable
            onDragStart={(event) => {
                closeTooltip();
                onDragStart(event, name);
            }}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
        >
            <span className="tool-name">
                {warningIcon && (
                    <span className="menu-item-warning" title="Workflow has validation warnings">
                        !{' '}
                    </span>
                )}
                {name}
            </span>

            {toolInfo &&
                (isPinned || isHovered) &&
                createPortal(
                    <div
                        className="workflow-tooltip"
                        style={{
                            top: tooltipPos.top,
                            left: tooltipPos.left,
                            transform: 'translateY(-50%)',
                        }}
                    >
                        {toolInfo.fullName && (
                            <div className="tooltip-section tooltip-fullname">
                                <span className="tooltip-text">{toolInfo.fullName}</span>
                            </div>
                        )}
                        <div className="tooltip-section">
                            <span className="tooltip-label">Function:</span>
                            <span className="tooltip-text">{toolInfo.function}</span>
                        </div>
                        {toolInfo.modality && (
                            <div className="tooltip-section">
                                <span className="tooltip-label">Expected Input:</span>
                                <span className="tooltip-text">{toolInfo.modality}</span>
                            </div>
                        )}
                        {toolInfo.keyParameters && (
                            <div className="tooltip-section">
                                <span className="tooltip-label">Key Parameters:</span>
                                <span className="tooltip-text">{toolInfo.keyParameters}</span>
                            </div>
                        )}
                        {toolInfo.keyPoints && (
                            <div className="tooltip-section">
                                <span className="tooltip-label">Key Points:</span>
                                <span className="tooltip-text">{toolInfo.keyPoints}</span>
                            </div>
                        )}
                        <div className="tooltip-section">
                            <span className="tooltip-label">Typical Use:</span>
                            <span className="tooltip-text">{toolInfo.typicalUse}</span>
                        </div>
                    </div>,
                    document.body,
                )}
        </div>
    );
}

export default WorkflowMenuItem;
