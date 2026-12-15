/**
 * Placing a tooltip card beside the element it describes, with all of it on
 * screen.
 *
 * The card has its usual width, the stylesheet's. When its text then makes it
 * taller than the window, it is made wider, as far as there is room beside the
 * element, which makes it shorter; a card that is still too tall scrolls. It is
 * centred on the element and moved up or down to stay inside the window.
 */

/** Kept free at the edges of the window, in px. */
const EDGE = 8;
/** Between the element and its card, in px. */
const GAP = 10;
/** How wide a card may become, in px, and by how much it grows at a time. */
export const WIDEST_TOOLTIP = 720;
export const TOOLTIP_WIDTH_STEP = 80;

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

/**
 * Sets the position and the size of `card`, a `position: fixed` element that
 * is in the page, to the right of `anchor`, the bounding rectangle of the
 * element it describes. Call it before the card is painted (a layout effect).
 */
export function placeTooltipBeside(card, anchor, view = { width: window.innerWidth, height: window.innerHeight }) {
    const { style } = card;
    // Measured as the stylesheet lays the card out, not as an earlier call left it.
    style.transform = 'none';
    style.width = '';
    style.maxHeight = 'none';
    const usual = parseFloat(getComputedStyle(card).width) || card.offsetWidth;
    // Padding and border, where the stylesheet's width does not count them.
    const around = card.offsetWidth - usual;
    const tallest = view.height - 2 * EDGE;
    const room = view.width - anchor.right - GAP - EDGE - around;

    // Narrower than usual only in a window too small for the usual width.
    let width = Math.min(usual, Math.max(0, view.width - 2 * EDGE - around));
    const widest = Math.max(width, Math.min(WIDEST_TOOLTIP, room));
    style.width = `${width}px`;
    while (card.offsetHeight > tallest && width < widest) {
        width = Math.min(width + TOOLTIP_WIDTH_STEP, widest);
        style.width = `${width}px`;
    }
    style.maxHeight = `${tallest}px`;
    style.overflowY = 'auto';

    const height = card.offsetHeight;
    const left = clamp(anchor.right + GAP, EDGE, Math.max(EDGE, view.width - EDGE - width - around));
    const top = clamp(anchor.top + anchor.height / 2 - height / 2, EDGE, Math.max(EDGE, view.height - EDGE - height));
    style.left = `${left}px`;
    style.top = `${top}px`;
}
