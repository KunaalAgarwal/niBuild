import { bidsSelectionPort } from '../utils/edgeMappingUtils.js';

// Record labels verbatim. Only CWL inputs and runtime slots use compiler-safe identifiers.
export function buildBidsQueryFiles(nodes, compilation) {
    const files = {};
    const datasets = nodes.map((node, index) => {
        const nodePath = node.data.authoringPath;
        const slot = 'dataset_' + (index + 1);
        const queryFile = nodes.length === 1 ? 'bids_query.json' : 'bids_queries/' + slot + '.json';
        const bindings = Object.fromEntries(
            compilation.inputBindings.filter((b) => b.nodePath === nodePath).map((b) => [b.port, b.inputName]),
        );
        const saved = node.data.bidsSelections;
        const selections = saved.selections ?? {};
        const imageBindings = Object.fromEntries(
            Object.keys(selections)
                .map((k) => [k, bindings[bidsSelectionPort(k)]])
                .filter(([, input]) => typeof input === 'string'),
        );
        files[queryFile] = {
            bids_version: saved.bidsVersion || '1.9.0',
            dataset_name: saved.datasetName || '',
            selections,
            input_bindings: imageBindings,
            directory_input: bindings.bids_directory ?? null,
            declared_inputs: Object.keys(compilation.cwl.inputs),
        };
        return { nodePath, slot, queryFile, bindings };
    });
    if (nodes.length > 1) {
        files['bids_manifest.json'] = { version: 1, datasets };
        // Keep the query entry point for older runner invocations and RO-Crate readers.
        files['bids_query.json'] = files['bids_manifest.json'];
    }
    return files;
}
