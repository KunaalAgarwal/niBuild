import { useEffect } from 'react';

/**
 * Canvas-scoped keyboard shortcuts.
 *
 * Bindings:
 *   Ctrl+Shift+L          → auto-layout
 *   Ctrl+C                → copy current selection (skipped inside an input/textarea)
 *   Ctrl+V                → paste (skipped inside an input/textarea)
 *   Ctrl+Z                → undo (skipped inside an input/textarea — native undo wins)
 *   Ctrl+Y / Ctrl+Shift+Z → redo (skipped inside an input/textarea)
 *
 * Ctrl+S is handled globally in main.jsx so it works from the sidebar and aux
 * tabs too — don't add it here (would double-fire).
 *
 * The Delete key is handled natively by ReactFlow via onNodesDelete; it doesn't
 * route through here.
 *
 * @param {object} handlers
 * @param {() => void} handlers.onAutoLayout
 * @param {() => void} [handlers.onCopy]
 * @param {() => void} [handlers.onPaste]
 * @param {() => void} [handlers.onUndo]
 * @param {() => void} [handlers.onRedo]
 */
export function useCanvasShortcuts({ onAutoLayout, onCopy, onPaste, onUndo, onRedo }) {
    useEffect(() => {
        const isEditableTarget = (target) =>
            target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        const hasTextSelection = () => {
            const s = window.getSelection();
            return s && s.type === 'Range' && !s.isCollapsed;
        };

        const handleKeyDown = (e) => {
            const mod = e.ctrlKey || e.metaKey;
            if (e.ctrlKey && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
                e.preventDefault();
                onAutoLayout?.();
            } else if (e.ctrlKey && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
                if (isEditableTarget(e.target) || hasTextSelection()) return;
                e.preventDefault();
                onCopy?.();
            } else if (e.ctrlKey && !e.shiftKey && (e.key === 'v' || e.key === 'V')) {
                if (isEditableTarget(e.target)) return;
                e.preventDefault();
                onPaste?.();
            } else if (mod && e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
                // Redo (Ctrl+Shift+Z) — checked before plain Ctrl+Z so the
                // shift variant isn't swallowed by the undo branch.
                if (isEditableTarget(e.target)) return;
                e.preventDefault();
                onRedo?.();
            } else if (mod && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
                if (isEditableTarget(e.target)) return;
                e.preventDefault();
                onUndo?.();
            } else if (mod && !e.shiftKey && (e.key === 'y' || e.key === 'Y')) {
                // Redo (Ctrl+Y) — Windows convention.
                if (isEditableTarget(e.target)) return;
                e.preventDefault();
                onRedo?.();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onAutoLayout, onCopy, onPaste, onUndo, onRedo]);
}
