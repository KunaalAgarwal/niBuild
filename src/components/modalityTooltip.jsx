import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { placeTooltipBeside } from '../utils/tooltipPlacement.js';
import '../styles/workflowMenuItem.css';

const TOOLTIP_DELAY_MS = 250;

function ModalityTooltip({ children, name, description }) {
    const [isHovered, setIsHovered] = useState(false);
    const elementRef = useRef(null);
    const tooltipRef = useRef(null);
    const tooltipTimer = useRef(null);

    // The tooltip is placed once it is in the page, when its size is known, and
    // before it is painted: beside the heading, all of it on screen.
    useLayoutEffect(() => {
        if (!isHovered || !tooltipRef.current || !elementRef.current) return;
        placeTooltipBeside(tooltipRef.current, elementRef.current.getBoundingClientRect());
    });

    const handleMouseEnter = () => {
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

    // Cancel any pending tooltip timer if the component unmounts mid-hover
    useEffect(
        () => () => {
            if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
        },
        [],
    );

    return (
        <>
            <div ref={elementRef} onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
                {children}
            </div>
            {isHovered &&
                description &&
                createPortal(
                    <div ref={tooltipRef} className="workflow-tooltip">
                        <div className="tooltip-section tooltip-fullname">
                            <span className="tooltip-text">{name}</span>
                        </div>
                        <div className="tooltip-section">
                            <span className="tooltip-label">Description</span>
                            <span className="tooltip-text">{description}</span>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}

export default ModalityTooltip;
