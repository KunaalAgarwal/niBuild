# Radial canvas tests

From the repository root, run `node --test utils/radial_tests/test_mappings.mjs` for mapping identity, legacy edges, replacement, and layout checks.

For the browser suite, start niBuild with `npm run dev`. With Playwright and its Chromium browser installed, run `node utils/radial_tests/test_canvas.mjs`. Set `PLAYWRIGHT_MODULE` to an external Playwright installation if needed. Set `NIBUILD_URL` to override the local app URL or `CDP_URL` to use an existing Chromium debugging endpoint.

The suite creates disposable browser contexts. It checks pointer, touch and keyboard wiring, grouped strands and default endpoint labels, hover retention between wires, symmetric port spacing, control alignment at several zoom levels, duplicate and incompatible drops, replacement, pinning, undo, reload, Docker tags, CWL parity with legacy edges, and the port picker in a ten-node graph.

Run `node utils/radial_tests/test_nodes.mjs` against the same server to check all node types, color families, text contrast, keyboard focus, a truncated tool name, paired badges, a five-node path at default zoom, real menu drops, undo and redo, and mixed-node CWL. To compare with an earlier build, set `PREVIOUS_CWL` to the saved CWL preview for the mixed fixture and, when comparing builds with the same visual palette, `PREVIOUS_COLORS` to its computed color snapshot. Set `NODE_SCREENSHOT` to save the connected path as a PNG.

Run `node utils/radial_tests/test_custom_steps.mjs` to verify the two-level custom-node picker, duplicate tool names, blocked internal inputs, branching from intermediate outputs, held drag, undo and redo, and the exported CWL after reload.
