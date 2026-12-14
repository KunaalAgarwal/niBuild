import { fromCanvasGraph, prepareCompilation } from './domain.js';
import { CATALOG_VERSION, BUILDER_VERSION } from './version.js';

export function prepareCanvas(graph) {
    return prepareCompilation({
        workflow: {
            workflowId: 'preview',
            revision: 1,
            catalogVersion: CATALOG_VERSION,
            builderVersion: BUILDER_VERSION,
        },
        graph: fromCanvasGraph(graph),
        execution: graph.execution,
    });
}
