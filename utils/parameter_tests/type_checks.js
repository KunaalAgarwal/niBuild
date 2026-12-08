import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import YAML from 'js-yaml';
import { TOOL_ANNOTATIONS as catalog } from '../../src/utils/toolAnnotations.js';
import { _injectParsedForTest as inject, _parseCWLDocumentForTest as parse } from '../../src/utils/cwlParser.js';
import { getToolConfigSync as get, invalidateMergeCache } from '../../src/utils/toolRegistry.js';
import { branches, kind, normalizeLiteral } from '../../src/utils/parameterSchema.js';
import { setEdit, applyParameterEdits } from '../../src/utils/parameterDraft.js';
import { buildCWLWorkflowObject, buildJobTemplate } from '../../src/hooks/buildWorkflow.js';
for (const { cwlPath: p } of Object.values(catalog))
    inject(p, parse(YAML.load(fs.readFileSync('public/' + p, 'utf8')), p));
invalidateMergeCache();
function checkSchema(s, label) {
    for (const b of branches(s)) {
        const k = kind(b);
        if (k === 'array') checkSchema(b.items, label);
        else if (k === 'record') Object.values(b.fields).forEach((f) => checkSchema(f.type, label));
        else
            assert.ok(
                ['File', 'Directory', 'string', 'int', 'long', 'double', 'float', 'boolean', 'enum'].includes(k),
                label + ' → ' + k,
            );
    }
}
let count = 0;
for (const tool of Object.keys(catalog)) {
    const t = get(tool);
    for (const [key, d] of Object.entries({ ...t.requiredInputs, ...t.optionalInputs })) {
        checkSchema(d.schema, tool + '.' + key);
        count++;
    }
}
function graph(tool, params = {}, other = {}) {
    return { nodes: [{ id: 'a', data: { label: tool, parameters: params, ...other } }], edges: [] };
}
function generate(g) {
    const { wf, jobDefaults, cwlDefaultKeys } = buildCWLWorkflowObject(g);
    return [wf, YAML.load(buildJobTemplate(wf, jobDefaults, cwlDefaultKeys))];
}
for (const [tool, key, value] of [
    ['mri_segstats', 'id', [2, 7]],
    ['whereami', 'coord', [-1.5, 2.00001, 3.5]],
    ['3dDeconvolve', 'gltsym', ['two words', 'two words']],
    ['fast', 'image_type', 1],
    ['bet', 'mask', false],
    ['bbregister', 'dof', '6'],
    ['fast', 'priors', { initialize_priors: { class: 'File', path: 'priors.mat' }, use_priors: false }],
    ['slicetimer', 'slice_order', { custom_order: { class: 'File', path: 'order.txt' } }],
    [
        '3dMEMA',
        'set',
        [
            {
                setname: 'A',
                subject: 'sub-01',
                beta: { class: 'File', path: 'a.nii' },
                tstat: { class: 'File', path: 'b.nii' },
            },
        ],
    ],
    [
        '3dDeconvolve',
        'stim_times',
        [
            { index: 1, file: { class: 'File', path: 'a.1D' }, model: 'BLOCK(1,1)' },
            { index: 2, file: { class: 'File', path: 'b.1D' }, model: 'GAM' },
        ],
    ],
    ['LabelGeometryMeasures', 'intensity_image', 'none'],
    ['melodic', 'input_files', [{ class: 'File', path: 'a.nii' }]],
]) {
    const g = graph(tool);
    const node = g.nodes[0];
    node.data = applyParameterEdits(node, setEdit({}, node.data, 'a', 'value', key, value));
    const [wf, job] = generate(g);
    assert.deepEqual(job[key], value, tool + '.' + key);
    assert.ok(!JSON.stringify(wf.inputs[key]).includes('"Any"'), key);
}
for (const [tool, key, expected] of [
    ['bianca', 'output_name', 'bianca_output'],
    ['susan', 'n_usans', 0],
    ['3dDeconvolve', 'stim_times', []],
]) {
    const [wf, job] = generate(graph(tool));
    assert.deepEqual(wf.inputs[key].default, expected);
    assert.deepEqual(job[key], expected);
}
for (const [tool, input] of [
    ['fslmerge', 'input_files'],
    ['3dttest++', 'setA'],
]) {
    const g = graph('bet', {}, { scatterInputs: ['input'] });
    g.nodes.push({ id: 'b', data: { label: tool } });
    g.edges.push({
        id: 'e',
        source: 'a',
        target: 'b',
        data: { mappings: [{ sourceOutput: 'brain_extraction', targetInput: input }] },
    });
    const [wf] = generate(g);
    assert.equal(wf.steps.bet.scatter, 'input');
    assert.equal(wf.steps[tool].scatter, undefined);
}
for (const m of ['dotproduct', 'flat_crossproduct', 'nested_crossproduct']) {
    const [wf] = generate(graph('bet', {}, { scatterInputs: ['input', 'output'], scatterMethod: m }));
    assert.deepEqual(wf.steps.bet.scatter, ['input', 'output']);
    assert.equal(wf.steps.bet.scatterMethod, m);
    assert.deepEqual(wf.outputs.brain_extraction.type, {
        type: 'array',
        items: m === 'nested_crossproduct' ? { type: 'array', items: ['null', 'File'] } : ['null', 'File'],
    });
}
assert.deepEqual(
    generate(graph('bet', {}, { scatterInputs: ['input'], whenExpression: '$(inputs.mask)' }))[0].outputs
        .brain_extraction.type,
    { type: 'array', items: ['null', 'File'] },
);
const [scatteredList, scatteredJob] = generate(graph('mri_segstats', { id: [2, 7] }, { scatterInputs: ['id'] }));
assert.equal(scatteredList.inputs.id.type.type, 'array');
assert.deepEqual(scatteredJob.id, [[2, 7]]);
assert.equal(normalizeLiteral('float', '0.00003'), 0.00003);
assert.throws(() => normalizeLiteral('long', '3.2'));
assert.deepEqual(normalizeLiteral({ type: 'array', items: 'Directory' }, [{ class: 'Directory', path: 'sub-01' }]), [
    { class: 'Directory', path: 'sub-01' },
]);
const n = graph('bet', { mask: false }).nodes[0];
const e = setEdit({}, n.data, n.id, 'value', 'mask', true);
assert.equal(
    applyParameterEdits({ ...n, data: { ...n.data, parameters: { mask: false, radius: 31 } } }, e).parameters.radius,
    31,
);
assert.throws(() => applyParameterEdits({ ...n, data: { ...n.data, parameters: {} } }, e), /changed elsewhere/);
assert.throws(() => applyParameterEdits(n, setEdit({}, n.data, n.id, 'expr', 'frac', 'inputs.fake + 1')), /no input/);
if (process.env.VALIDATE_CWL) {
    for (const tool of ['bet', 'fast', '3dMEMA', '3dDeconvolve', '3dttest++', 'whereami']) {
        const [wf] = generate(graph(tool));
        const dir = path.dirname(__filename);
        fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true });
        if (!fs.existsSync(path.join(dir, 'cwl'))) fs.symlinkSync(path.resolve('public/cwl'), path.join(dir, 'cwl'));
        const f = path.join(dir, 'workflows', tool + '.cwl');
        fs.writeFileSync(f, YAML.dump(wf, { noRefs: true }));
        execFileSync(process.env.CWLTOOL_BIN || 'cwltool', ['--validate', f], { stdio: ['ignore', 'pipe', 'pipe'] });
    }
}
console.log(
    `PASS ${Object.keys(catalog).length} tool schemas, ${count} input ports, typed job values, defaults, unions, scatter/gather, and conflict checks`,
);
