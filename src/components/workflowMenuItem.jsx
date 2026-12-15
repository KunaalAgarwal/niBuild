import { useState, useRef, useEffect, useId, useLayoutEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import TooltipLinks from './TooltipLinks.jsx';
import { placeTooltipBeside } from '../utils/tooltipPlacement.js';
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
    const itemRef = useRef(null);
    const tooltipRef = useRef(null);
    const tooltipTimer = useRef(null);
    const showTooltip = Boolean(toolInfo) && (isPinned || isHovered);

    // The tooltip is placed once it is in the page, when its size is known, and
    // before it is painted: beside the item, all of it on screen.
    useLayoutEffect(() => {
        if (!showTooltip || !tooltipRef.current || !itemRef.current) return;
        placeTooltipBeside(tooltipRef.current, itemRef.current.getBoundingClientRect());
    });

    const handleMouseEnter = () => {
        // A pinned tooltip stays the only one on screen.
        if (pinnedId !== null) return;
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
        setPinnedItemId(itemId);
    };

    // While pinned, a press anywhere but on this item or in its tooltip closes
    // the tooltip. A press on the item itself is left to handleClick and to
    // drag start; one in the tooltip is left to the links it holds.
    useEffect(() => {
        if (!isPinned) return;
        const handlePress = (event) => {
            if (itemRef.current?.contains(event.target) || tooltipRef.current?.contains(event.target)) return;
            setPinnedItemId(null);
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

    // The tooltip is a child of the item to React, though not in the page: what
    // is done in it (a click on a link) is kept from the item's own handlers.
    const keepInTooltip = (event) => event.stopPropagation();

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

            {showTooltip &&
                createPortal(
                    <div
                        ref={tooltipRef}
                        className="workflow-tooltip"
                        onClick={keepInTooltip}
                        onDoubleClick={keepInTooltip}
                        onDragStart={keepInTooltip}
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
                        {toolInfo.links?.length > 0 && (
                            <div className="tooltip-section">
                                <span className="tooltip-label">References:</span>
                                <span className="tooltip-text">
                                    <TooltipLinks links={toolInfo.links} />
                                </span>
                            </div>
                        )}
                    </div>,
                    document.body,
                )}
        </div>
    );
}

export default WorkflowMenuItem;
