# BIDS editor checks

Start niBuild with `npm run dev`, then run `node utils/bids_tests/test_editor.mjs` with Playwright and Chromium installed. Set `PLAYWRIGHT_MODULE` to an external Playwright installation or `CDP_URL` to use an existing Chromium debugging endpoint. `NIBUILD_URL` overrides the local app URL.

The suite uses a disposable browser context and metadata for 40 subjects; it needs no imaging downloads. It checks keyboard subject selection, participant search, filtered selection, output filters and counts, event-file settings, unique output names, file-preview pagination, unchanged save format, save/reopen, cancellation, and layouts at 320, 580, and 900 pixels. Searching and switching sections must leave the editor clean. An unloaded node must open its editor before offering the folder picker; importing metadata and clicking Data again must reuse that tab.
