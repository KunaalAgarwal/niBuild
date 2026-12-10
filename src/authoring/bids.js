import { bidsSelectionPort } from '../utils/edgeMappingUtils.js';
import { failure, pick } from './graph.js';

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const datasetInfo = (d) => ({
    datasetId: d.datasetId,
    datasetName: String(d.datasetName ?? d.structure?.datasetName ?? ''),
    bidsVersion: String(d.bidsVersion ?? d.structure?.bidsVersion ?? ''),
});
const matches = (filter, value) =>
    filter == null || filter === 'all' || (Array.isArray(filter) ? filter.includes(value) : filter === value);
function filesForSubject(subject) {
    const result = [];
    for (const [session, types] of Object.entries(subject.sessions || {})) {
        for (const [datatype, files] of Object.entries(types)) {
            for (const file of files)
                result.push({ session: session === '_nosession' ? null : session, datatype, file });
        }
    }
    return result;
}
function records(subject) {
    const groups = new Map();
    for (const { session, datatype, file } of filesForSubject(subject)) {
        const { task = null, run = null, acq = null } = file.entities ?? {};
        const group = { session, datatype, suffix: file.suffix, task, run, acq };
        const key = JSON.stringify(group);
        if (!groups.has(key)) groups.set(key, { ...group, imageCount: 0, eventCount: 0, sidecarKeys: new Set() });
        const g = groups.get(key);
        g.imageCount++;
        if (file.eventsPath) g.eventCount++;
        if (file.sidecar && typeof file.sidecar === 'object' && !Array.isArray(file.sidecar))
            for (const k of Object.keys(file.sidecar)) g.sidecarKeys.add(k);
    }
    return [...groups]
        .sort(([a], [b]) => order(a, b))
        .map(([, g]) => ({ ...g, sidecarKeys: [...g.sidecarKeys].sort() }));
}
export async function bidsOperation(name, args, { roots = [], datasets = [], registerDataset } = {}) {
    const list = datasets instanceof Map ? [...datasets.values()] : datasets;
    if (name === 'nibuild_list_bids_datasets')
        return {
            items: list.map(datasetInfo).sort((a, b) => order(a.datasetId, b.datasetId)),
            roots: roots.map((r) => pick(r, ['rootId', 'label'])).sort((a, b) => order(a.rootId, b.rootId)),
        };
    if (name === 'nibuild_register_bids_dataset') {
        if (!roots.some((r) => r.rootId === args.rootId))
            throw failure('FORBIDDEN', 'This directory root is outside the granted roots.', 403);
        if (!registerDataset) throw failure('ASSET_UNAVAILABLE', 'The registered folder cannot be accessed.', 503);
        return datasetInfo(await registerDataset(args));
    }
    const d = list.find((x) => x.datasetId === args.datasetId);
    if (!d) throw failure('DATASET_NOT_FOUND', 'Unknown dataset: ' + args.datasetId, 404);
    const structure = d.structure || d.bidsStructure;
    if (!structure?.subjects) throw failure('ASSET_UNAVAILABLE', 'Dataset inventory is unavailable.', 503);
    const issues = (d.issues || []).slice();
    const subjects = Object.entries(structure.subjects).sort(([a], [b]) => order(a, b));
    const search = (args.search || '').toLowerCase(),
        offset = args.offset ?? 0,
        limit = args.limit ?? 100;
    if (name === 'nibuild_get_bids_inventory') {
        const found = subjects.filter(([id]) =>
            [id, ...Object.values(structure.participants?.[id] || {})].some((v) =>
                String(v).toLowerCase().includes(search),
            ),
        );
        return {
            dataset: datasetInfo(d),
            subjects: found.slice(offset, offset + limit).map(([subjectId, s]) => ({ subjectId, records: records(s) })),
            totalSubjects: found.length,
            issues,
            ...(args.includeStructure ? { structure } : {}),
        };
    }
    if (name !== 'nibuild_preview_bids') throw failure('INVALID_REQUEST', 'Unknown BIDS operation.', 400);
    const counts = Object.create(null),
        rows = [];
    for (const [label, s] of Object.entries(args.selections).sort(([a], [b]) => order(a, b))) {
        const port = bidsSelectionPort(label);
        counts[port] = 0;
        for (const [id, subject] of subjects) {
            if (!matches(s.subjects, id)) continue;
            for (const { session, datatype, file } of filesForSubject(subject)) {
                if (!matches(s.sessions, session) || datatype !== s.datatype || file.suffix !== s.suffix) continue;
                const e = file.entities || {};
                if (!matches(s.task, e.task) || !matches(s.run, e.run) || !matches(s.acq, e.acq)) continue;
                counts[port]++;
                if (
                    s.extract_sidecar_params?.length &&
                    file.sidecar != null &&
                    (typeof file.sidecar !== 'object' || Array.isArray(file.sidecar))
                ) {
                    issues.push({
                        severity: 'warning',
                        code: 'BIDS_INVALID_SIDECAR',
                        port,
                        message: 'Expected a JSON object in the sidecar for ' + file.relativePath + '.',
                    });
                }
                if ((label + ' ' + file.relativePath).toLowerCase().includes(search))
                    rows.push({
                        port,
                        relativePath: file.relativePath,
                        ...(s.include_events && file.eventsPath ? { eventsPath: file.eventsPath } : {}),
                    });
            }
        }
        if (!counts[port])
            issues.push({
                severity: 'warning',
                code: 'BIDS_NO_MATCHES',
                port,
                message: 'No matching images for ' + port + '.',
            });
    }
    rows.sort((a, b) => order(a.port, b.port) || order(a.relativePath, b.relativePath));
    return {
        datasetId: d.datasetId,
        counts,
        matches: rows.slice(offset, offset + limit),
        totalMatches: rows.length,
        issues,
    };
}
