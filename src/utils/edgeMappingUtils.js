import { acceptsMultiple } from './radialMappings.js';
import { buildArrayTypedInputs, computeScatteredNodes } from './scatterPropagation.js';
import { getToolConfigSync } from './toolRegistry.js';
import { checkExtensionCompatibility } from './extensionValidation.js';
import { getTemplateById } from '../data/standardTemplates.js';

/**
 * Type compatibility checking utilities for edge mapping.
 * Used by the workflow canvas to validate output→input connections.
 */

export const getBaseType = (type) => {
    // Remove nullable (?) and array ([]) modifiers
    return type?.replace(/[?[\]]/g, '') || 'File';
};

export const isArrayType = (type) => type?.includes('[]') || false;

// User-defined image group names share the port namespace with the whole-dataset Directory.
export const bidsSelectionPort = (name) =>
    name === 'bids_directory' || name.startsWith('selection/') ? 'selection/' + encodeURIComponent(name) : name;

export const formatTypeHint = (type, extensions) => {
    const baseType = getBaseType(type);
    const isArray = isArrayType(type);
    const suffix = isArray ? '[]' : '';

    if (baseType === 'File' && extensions && extensions.length > 0) {
        return extensions.map((ext) => ext + suffix).join(', ');
    }

    return type || 'File';
};

export const checkTypeCompatibility = (
    outputType,
    inputType,
    outputExtensions = null,
    inputAcceptedExtensions = null,
    sourceIsScattered = false,
) => {
    if (!outputType || !inputType) return { compatible: true, warning: true, reason: 'Type information unavailable' };

    const outBase = getBaseType(outputType);
    const inBase = getBaseType(inputType);

    // 'any' type (used by dummy I/O nodes) is always compatible
    if (outBase === 'any' || inBase === 'any') return { compatible: true };

    // Enum ↔ string: enums are constrained strings, treat as compatible
    if ((outBase === 'enum' && inBase === 'string') || (outBase === 'string' && inBase === 'enum')) {
        return { compatible: true };
    }

    // File[] ↔ Directory: a collection of files is compatible with a directory
    if (
        (outBase === 'File' && inBase === 'Directory' && isArrayType(outputType)) ||
        (outBase === 'Directory' && inBase === 'File' && isArrayType(inputType))
    ) {
        return { compatible: true, warning: true, reason: 'File[] treated as Directory' };
    }

    // Base type check — must match before considering array/scatter dimensions
    if (outBase !== inBase) {
        return { compatible: false, reason: `Type mismatch: ${outputType} → ${inputType}` };
    }

    // Extension compatibility check for File types
    // Save warning but don't return early — scatter/gather checks below take priority
    let extWarning = null;
    if (outBase === 'File' && (outputExtensions || inputAcceptedExtensions)) {
        const extCompat = checkExtensionCompatibility(outputExtensions, inputAcceptedExtensions);
        if (!extCompat.compatible) {
            return {
                compatible: false,
                reason: extCompat.reason,
                isExtensionMismatch: true,
            };
        }
        if (extCompat.warning) {
            extWarning = { warning: true, reason: extCompat.reason, isExtensionWarning: true };
        }
    }

    const outArray = isArrayType(outputType);
    const inArray = isArrayType(inputType);

    // Array → scalar: scatter unwraps the array across downstream inputs
    if (outArray && !inArray) {
        return {
            compatible: true,
            scatterNote: true,
            reason: `Array output (${outputType}) will scatter across ${inputType} inputs`,
        };
    }
    // Scalar → array: normally incompatible, but valid when source is scattered (gather)
    if (!outArray && inArray) {
        if (sourceIsScattered) {
            return {
                compatible: true,
                gatherNote: true,
                reason: 'Scatter outputs will be gathered into a single array input',
            };
        }
        return { compatible: false, reason: `Type mismatch: ${outputType} cannot satisfy ${inputType}` };
    }

    // Scatter inheritance note: scalar → scalar when source is scattered
    if (sourceIsScattered && !outArray && !inArray) {
        return { compatible: true, scatterNote: true, reason: 'Scatter will be inherited by this step' };
    }

    if (extWarning) return { compatible: true, ...extWarning };
    return { compatible: true };
};

/**
 * Get tool inputs/outputs, with fallback for undefined tools.
 * Includes file extension metadata for validation.
 *
 * For custom workflow nodes, collects IO from all internal non-dummy nodes
 * with namespaced identifiers (internalNodeId/ioName) and group metadata.
 */
export const getToolIO = (nodeData) => {
    const { label: toolLabel, isDummy, isCustomWorkflow, internalNodes } = nodeData;

    // Standard Template nodes: one File output named after the template id,
    // offering what the file is (".surf.gii" is not ".nii.gz"), so that it
    // connects to the inputs that take it and to no others. A node whose id is
    // not in the registry falls through to the generic dummy-node handling below.
    const tpl = isDummy && nodeData.isStandardTemplate ? getTemplateById(nodeData.templateId) : null;
    if (tpl) {
        return {
            outputs: [
                {
                    name: tpl.id,
                    type: 'File',
                    label: tpl.label,
                    description: tpl.citation || '',
                    extensions: tpl.extensions,
                },
            ],
            inputs: [],
            isGeneric: false,
            isStandardTemplate: true,
        };
    }

    // BIDS Input nodes: dynamic outputs from BIDS selections
    if (isDummy && nodeData.isBIDS) {
        const selections = nodeData.bidsSelections?.selections || {};
        const fileOutputs =
            Object.keys(selections).length > 0
                ? Object.entries(selections).map(([key]) => ({
                      name: bidsSelectionPort(key),
                      type: 'File[]',
                      label: key,
                      extensions: [],
                  }))
                : [{ name: 'data', type: 'File[]', label: 'data (no selections yet)', extensions: [] }];
        const outputs = [
            ...fileOutputs,
            {
                name: 'bids_directory',
                type: 'Directory',
                label: 'Entire BIDS Directory',
                description: 'Used when bids_dir is accepted as input',
                extensions: [],
            },
        ];
        return {
            outputs,
            inputs: [],
            isGeneric: false,
            isBIDS: true,
        };
    }

    // Dummy I/O nodes accept any data type
    if (isDummy) {
        return {
            outputs: [{ name: 'data', type: 'any', label: 'data', extensions: [] }],
            inputs: [{ name: 'data', type: 'any', label: 'data', acceptedExtensions: null }],
            isGeneric: true,
            isDummy: true,
        };
    }

    // Custom workflow nodes: aggregate IO from all internal non-dummy nodes
    if (isCustomWorkflow && internalNodes) {
        const steps = internalNodes.filter((n) => !n.isDummy);
        const labels = new Map();
        const counts = new Map();
        const title = (n) => n.displayLabel || n.label;
        for (const step of steps) counts.set(title(step), (counts.get(title(step)) || 0) + 1);
        const seen = new Map();
        for (const step of steps) {
            const name = title(step),
                ordinal = (seen.get(name) || 0) + 1;
            seen.set(name, ordinal);
            labels.set(step.id, counts.get(name) > 1 ? `${name} (${ordinal})` : name);
        }
        // Plain input placeholders expose an input to the parent. BIDS and template
        // nodes already supply concrete values when the custom graph expands.
        const sourceLabels = new Map(labels);
        for (const n of internalNodes) if (n.isBIDS || n.isStandardTemplate) sourceLabels.set(n.id, title(n));
        const sources = new Map();
        const internalEdges = nodeData.internalEdges || [];
        for (const edge of internalEdges) {
            if (!sourceLabels.has(edge.source)) continue;
            for (const mapping of edge.data?.mappings || []) {
                const key = `${edge.target}/${mapping.targetInput}`;
                if (!sources.has(key)) sources.set(key, []);
                sources.get(key).push(`${sourceLabels.get(edge.source)} · ${mapping.sourceOutput}`);
            }
        }
        const graph = internalNodes.map((n) => ({ id: n.id, data: n }));
        const { scatteredNodeIds } = computeScatteredNodes(graph, internalEdges, buildArrayTypedInputs(graph));
        const io = { inputs: [], outputs: [], isCustomWorkflow: true, isGeneric: false };
        for (const step of steps) {
            if (!getToolConfigSync(step.label)) continue;
            const ports = getToolIO({ label: step.label });
            for (const side of ['inputs', 'outputs']) {
                for (const port of ports[side]) {
                    const name = `${step.id}/${port.name}`;
                    const owners = side === 'inputs' ? sources.get(name) || [] : [];
                    const multi = acceptsMultiple(port, step, owners);
                    io[side].push({
                        ...port,
                        name,
                        shortName: port.name,
                        stepId: step.id,
                        stepName: labels.get(step.id),
                        internallyWired: owners.length > 0,
                        multiple: multi,
                        blocked: owners.length && !multi ? `Wired inside from ${owners.join(', ')}` : undefined,
                        scattered: scatteredNodeIds.has(step.id),
                    });
                }
            }
        }
        for (const side of ['inputs', 'outputs']) {
            const names = new Set(),
                repeated = new Set();
            for (const p of io[side]) {
                if (names.has(p.shortName)) repeated.add(p.shortName);
                names.add(p.shortName);
            }
            for (const p of io[side])
                p.displayName = repeated.has(p.shortName) ? `${p.stepName} · ${p.shortName}` : p.shortName;
        }
        return io;
    }

    const tool = getToolConfigSync(toolLabel);
    if (tool) {
        return {
            outputs: Object.entries(tool.outputs).map(([name, def]) => ({
                name,
                type: def.type,
                label: def.label || name,
                description: def.description || def.label || name,
                extensions: def.extensions || [],
                enumSymbols: def.enumSymbols || null,
            })),
            inputs: [
                // Required inputs first
                ...Object.entries(tool.requiredInputs).map(([name, def]) => ({
                    name,
                    type: def.type,
                    label: def.label || name,
                    description: def.description || def.label || name,
                    acceptedExtensions: def.acceptedExtensions || null,
                    required: true,
                    enumSymbols: def.enumSymbols || def.options || null,
                })),
                // Optional inputs second
                ...Object.entries(tool.optionalInputs || {}).map(([name, def]) => ({
                    name,
                    type: def.type,
                    label: def.label || name,
                    description: def.description || def.label || name,
                    acceptedExtensions: def.acceptedExtensions || null,
                    required: false,
                    enumSymbols: def.enumSymbols || def.options || null,
                })),
            ],
            isGeneric: false,
        };
    }
    // Fallback for undefined tools
    return {
        outputs: [{ name: 'output', type: 'File', label: 'Output', extensions: [] }],
        inputs: [{ name: 'input', type: 'File', label: 'Input', acceptedExtensions: null }],
        isGeneric: true,
    };
};
