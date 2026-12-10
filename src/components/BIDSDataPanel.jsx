import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import '../styles/bidsDataModal.css';

/** Official BIDS datatype definitions */
const DATATYPE_DEFS = {
    func: 'Task-based and resting state functional MRI',
    dwi: 'Diffusion weighted imaging',
    fmap: 'Field inhomogeneity mapping data (field maps)',
    anat: 'Structural imaging (T1, T2, PD, etc.)',
    perf: 'Perfusion imaging',
    meg: 'Magnetoencephalography',
    eeg: 'Electroencephalography',
    ieeg: 'Intracranial electroencephalography',
    beh: 'Behavioral data',
    pet: 'Positron emission tomography',
    micr: 'Microscopy',
    nirs: 'Near infrared spectroscopy',
    emg: 'Electromyography',
    motion: 'Motion capture',
};

/** Common BIDS suffix definitions */
const SUFFIX_DEFS = {
    T1w: 'T1-weighted image',
    T2w: 'T2-weighted image',
    T1map: 'T1 relaxation time map',
    T2map: 'T2 relaxation time map',
    T2starw: 'T2*-weighted image',
    T2starmap: 'T2* relaxation time map',
    FLAIR: 'Fluid-attenuated inversion recovery',
    PDw: 'Proton density weighted image',
    PDmap: 'Proton density map',
    defacemask: 'Defacing mask',
    bold: 'Blood oxygen level dependent (fMRI)',
    boldref: 'BOLD reference image',
    sbref: 'Single-band reference image',
    dwi: 'Diffusion weighted image',
    magnitude: 'Magnitude image',
    magnitude1: 'First magnitude image',
    magnitude2: 'Second magnitude image',
    phasediff: 'Phase difference map',
    fieldmap: 'Field map',
    epi: 'EPI field map',
    asl: 'Arterial spin labeling',
    m0scan: 'M0 calibration scan',
    pet: 'PET image',
    eeg: 'EEG recording',
    meg: 'MEG recording',
    ieeg: 'Intracranial EEG recording',
    SEM: 'Scanning electron microscopy',
    SPIM: 'Selective plane illumination microscopy',
    nirs: 'NIRS recording',
    MP2RAGE: 'Magnetization prepared 2 rapid gradient echoes',
    UNIT1: 'Unified T1 image',
    VFA: 'Variable flip angle',
    MTsat: 'Magnetization transfer saturation',
    MTS: 'Magnetization transfer saturation',
    TB1TFL: 'B1 map (TurboFLASH)',
    MEGRE: 'Multi-echo gradient echo',
    MESE: 'Multi-echo spin echo',
    IRT1: 'Inversion recovery T1 mapping',
};

function autoLabel(group) {
    const parts = [group.suffix || group.datatype];
    if (group.task && group.task !== 'all') parts.push(group.task);
    return parts.join('_').toLowerCase();
}

function nextGroupId() {
    return crypto.randomUUID();
}

/**
 * Convert persisted savedSelections (external form) → internal panel state.
 * Auto-discovers everything if no saved selections are provided.
 */
function buildInternalStateFromSaved(savedSelections, bidsStructure) {
    const allSubjectIds = bidsStructure?.subjects ? Object.keys(bidsStructure.subjects).sort() : [];
    if (savedSelections?.selections && Object.keys(savedSelections.selections).length > 0) {
        const firstSel = Object.values(savedSelections.selections)[0];
        let subjects;
        if (firstSel.subjects === 'all') {
            subjects = new Set(allSubjectIds);
        } else {
            const valid = (firstSel.subjects || []).filter((s) => allSubjectIds.includes(s));
            subjects = new Set(valid);
        }
        const datatypes = new Set();
        for (const sel of Object.values(savedSelections.selections)) {
            datatypes.add(sel.datatype);
        }
        const groups = [];
        for (const [label, sel] of Object.entries(savedSelections.selections)) {
            groups.push({
                id: nextGroupId(),
                datatype: sel.datatype,
                suffix: sel.suffix,
                task: sel.task || 'all',
                run: sel.run || 'all',
                includeEvents: sel.include_events || false,
                extractSidecarParams: sel.extract_sidecar_params || [],
                label,
            });
        }
        return { selectedSubjects: subjects, selectedDataTypes: datatypes, outputGroups: groups, subjectSearch: '' };
    }
    // Default initialization
    if (!bidsStructure?.subjects) {
        return {
            selectedSubjects: new Set(),
            selectedDataTypes: new Set(),
            outputGroups: [],
            subjectSearch: '',
        };
    }
    const allDatatypes = new Set();
    for (const sub of Object.values(bidsStructure.subjects)) {
        for (const ses of Object.values(sub.sessions)) {
            for (const dt of Object.keys(ses)) {
                allDatatypes.add(dt);
            }
        }
    }
    const groups = [];
    for (const dt of [...allDatatypes].sort()) {
        const suffixes = new Set();
        for (const sub of Object.values(bidsStructure.subjects)) {
            for (const ses of Object.values(sub.sessions)) {
                if (!ses[dt]) continue;
                for (const f of ses[dt]) {
                    suffixes.add(f.suffix);
                }
            }
        }
        for (const suffix of [...suffixes].sort()) {
            const group = {
                id: nextGroupId(),
                datatype: dt,
                suffix,
                task: 'all',
                run: 'all',
                includeEvents: dt === 'func' && suffix === 'bold',
                extractSidecarParams: [],
                label: '',
            };
            group.label = autoLabel(group);
            groups.push(group);
        }
    }
    return {
        selectedSubjects: new Set(allSubjectIds),
        selectedDataTypes: allDatatypes,
        outputGroups: groups,
        subjectSearch: '',
    };
}

/**
 * BIDSDataPanel — BIDS browser. Renders as a full aux tab. The panel converts
 * `savedSelections` to internal state.
 */
function BIDSDataPanel({ bidsStructure, savedSelections, onSave, onCancel, onDirtyChange = null, onChooseDirectory }) {
    // Ref-mirror onDirtyChange so the dirty-watch effect doesn't need it as a
    // dep (caller doesn't have to memoize).
    const onDirtyChangeRef = useRef(onDirtyChange);
    onDirtyChangeRef.current = onDirtyChange;

    // Subject / datatype / output group state
    const [selectedSubjects, setSelectedSubjects] = useState(new Set());
    const [subjectSearch, setSubjectSearch] = useState('');
    const [activeSection, setActiveSection] = useState('outputs');
    const [pathSearch, setPathSearch] = useState('');
    const [previewLimit, setPreviewLimit] = useState(100);
    const scrollRef = useRef(null);

    useEffect(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
    }, [activeSection]);
    const [selectedDataTypes, setSelectedDataTypes] = useState(new Set());
    const [outputGroups, setOutputGroups] = useState([]);

    // Derived: all subject IDs
    const allSubjectIds = useMemo(() => {
        if (!bidsStructure?.subjects) return [];
        return Object.keys(bidsStructure.subjects).sort();
    }, [bidsStructure]);

    const participants = useMemo(() => bidsStructure?.participants || {}, [bidsStructure]);

    // One-time initialization. We do not re-init when bidsStructure flips identity
    // unless we've never initialized. `initialized` is React state (not a ref) so
    // its flip triggers re-runs of dependent effects — specifically the dirty-watch
    // effect below, which needs to see the post-init state on its first "real" run.
    const [initialized, setInitialized] = useState(false);
    useEffect(() => {
        if (initialized) return;
        if (!bidsStructure) return;
        const s = buildInternalStateFromSaved(savedSelections, bidsStructure);
        setSelectedSubjects(s.selectedSubjects);
        setSelectedDataTypes(s.selectedDataTypes);
        setOutputGroups(s.outputGroups);
        setSubjectSearch(s.subjectSearch);
        setInitialized(true);
    }, [bidsStructure, savedSelections, initialized]);

    // ---- Dirty tracking -------------------------------------------------------
    // Initialization is async (gated on bidsStructure availability and a one-shot
    // setInitialized(true) call). The first time this effect runs with
    // initialized === true, state already reflects the just-loaded saved selection
    // — which we want to count as the clean baseline. Subsequent state changes are
    // user edits → emit dirty=true.
    const isFirstPostInitRef = useRef(true);
    useEffect(() => {
        if (!initialized) return;
        if (isFirstPostInitRef.current) {
            isFirstPostInitRef.current = false;
            return;
        }
        onDirtyChangeRef.current?.(true);
    }, [initialized, selectedSubjects, selectedDataTypes, outputGroups]);

    // Derived: data type availability across selected subjects
    const datatypeAvailability = useMemo(() => {
        if (!bidsStructure?.subjects) return new Map();
        const counts = new Map();
        for (const subId of selectedSubjects) {
            const sub = bidsStructure.subjects[subId];
            if (!sub) continue;
            const seen = new Set();
            for (const ses of Object.values(sub.sessions)) {
                for (const dt of Object.keys(ses)) seen.add(dt);
            }
            for (const dt of seen) {
                counts.set(dt, (counts.get(dt) || 0) + 1);
            }
        }
        return counts;
    }, [bidsStructure, selectedSubjects]);

    const allDatatypes = useMemo(() => {
        if (!bidsStructure?.subjects) return [];
        const dts = new Set();
        for (const sub of Object.values(bidsStructure.subjects)) {
            for (const ses of Object.values(sub.sessions)) {
                for (const dt of Object.keys(ses)) dts.add(dt);
            }
        }
        return [...dts].sort();
    }, [bidsStructure]);

    const availableFilters = useMemo(() => {
        if (!bidsStructure?.subjects) return {};
        const result = {};
        for (const dt of selectedDataTypes) {
            const suffixes = new Set();
            const tasks = new Set();
            const runs = new Set();
            for (const subId of selectedSubjects) {
                const sub = bidsStructure.subjects[subId];
                if (!sub) continue;
                for (const ses of Object.values(sub.sessions)) {
                    if (!ses[dt]) continue;
                    for (const f of ses[dt]) {
                        suffixes.add(f.suffix);
                        if (f.entities.task) tasks.add(f.entities.task);
                        if (f.entities.run) runs.add(f.entities.run);
                    }
                }
            }
            result[dt] = {
                suffixes: [...suffixes].sort(),
                tasks: [...tasks].sort(),
                runs: [...runs].sort(),
            };
        }
        return result;
    }, [bidsStructure, selectedSubjects, selectedDataTypes]);

    const resolvedPaths = useMemo(() => {
        if (!bidsStructure?.subjects) return [];
        const paths = [];
        for (const group of outputGroups) {
            for (const subId of selectedSubjects) {
                const sub = bidsStructure.subjects[subId];
                if (!sub) continue;
                for (const ses of Object.values(sub.sessions)) {
                    if (!ses[group.datatype]) continue;
                    for (const f of ses[group.datatype]) {
                        if (f.suffix !== group.suffix) continue;
                        if (group.task && group.task !== 'all' && f.entities.task !== group.task) continue;
                        if (group.run && group.run !== 'all' && f.entities.run !== group.run) continue;
                        paths.push({ groupId: group.id, group: group.label, path: f.relativePath });
                    }
                }
            }
        }
        return paths;
    }, [bidsStructure, selectedSubjects, outputGroups]);

    const groupFileCounts = useMemo(() => {
        const counts = {};
        for (const p of resolvedPaths) {
            counts[p.groupId] = (counts[p.groupId] || 0) + 1;
        }
        return counts;
    }, [resolvedPaths]);

    const toggleSubject = useCallback((subId) => {
        setSelectedSubjects((prev) => {
            const next = new Set(prev);
            if (next.has(subId)) next.delete(subId);
            else next.add(subId);
            return next;
        });
    }, []);

    const toggleDataType = useCallback((dt) => {
        setSelectedDataTypes((prev) => {
            const next = new Set(prev);
            if (next.has(dt)) {
                next.delete(dt);
                setOutputGroups((groups) => groups.filter((g) => g.datatype !== dt));
            } else {
                next.add(dt);
            }
            return next;
        });
    }, []);

    const updateGroup = useCallback((groupId, updates) => {
        setOutputGroups((prev) =>
            prev.map((g) => {
                if (g.id !== groupId) return g;
                const updated = { ...g, ...updates };
                if (!updates.label && updates.suffix !== undefined) {
                    updated.label = autoLabel(updated);
                }
                return updated;
            }),
        );
    }, []);

    const removeGroup = useCallback((groupId) => {
        setOutputGroups((prev) => prev.filter((g) => g.id !== groupId));
    }, []);

    const addGroup = useCallback(() => {
        const dt = [...selectedDataTypes][0] || 'anat';
        const filters = availableFilters[dt] || {};
        const suffix = (filters.suffixes || [])[0] || 'T1w';
        const group = {
            id: nextGroupId(),
            datatype: dt,
            suffix,
            task: 'all',
            run: 'all',
            includeEvents: false,
            extractSidecarParams: [],
            label: '',
        };
        group.label = autoLabel(group);
        setOutputGroups((prev) => {
            const base = group.label;
            let label = base;
            let index = 2;
            while (prev.some((g) => g.label === label)) label = `${base}_${index++}`;
            return [...prev, { ...group, label }];
        });
    }, [selectedDataTypes, availableFilters]);

    const handleSave = useCallback(() => {
        if (outputGroups.length === 0) {
            onSave(null);
            onDirtyChangeRef.current?.(false);
            return;
        }
        const allSelected = selectedSubjects.size === allSubjectIds.length;
        const selections = {};
        for (const group of outputGroups) {
            const sel = {
                datatype: group.datatype,
                suffix: group.suffix,
                subjects: allSelected ? 'all' : [...selectedSubjects].sort(),
                sessions: 'all',
            };
            if (group.task && group.task !== 'all') sel.task = group.task;
            if (group.run && group.run !== 'all') sel.run = group.run;
            if (group.includeEvents) sel.include_events = true;
            if (group.extractSidecarParams.length > 0) {
                sel.extract_sidecar_params = group.extractSidecarParams;
            }
            selections[group.label] = sel;
        }
        onSave({
            selections,
            datasetName: bidsStructure?.datasetName || '',
            bidsVersion: bidsStructure?.bidsVersion || '',
        });
        onDirtyChangeRef.current?.(false);
    }, [outputGroups, selectedSubjects, allSubjectIds, bidsStructure, onSave]);

    const filteredSubjects = useMemo(() => {
        if (!subjectSearch.trim()) return allSubjectIds;
        const q = subjectSearch.toLowerCase();
        return allSubjectIds.filter((id) => {
            if (id.toLowerCase().includes(q)) return true;
            const demo = participants[id];
            if (demo) {
                return Object.values(demo).some((v) => String(v).toLowerCase().includes(q));
            }
            return false;
        });
    }, [allSubjectIds, subjectSearch, participants]);

    const nameErrors = useMemo(() => {
        const errors = {};
        for (const group of outputGroups) {
            if (!group.label.trim()) errors[group.id] = 'Give this output a name.';
            else if (outputGroups.some((other) => other.id !== group.id && other.label === group.label)) {
                errors[group.id] = 'Use a unique name for each output.';
            }
        }
        return errors;
    }, [outputGroups]);

    const filteredPaths = useMemo(() => {
        const query = pathSearch.trim().toLowerCase();
        return resolvedPaths.filter((entry) => `${entry.group} ${entry.path}`.toLowerCase().includes(query));
    }, [resolvedPaths, pathSearch]);

    const setFilteredSubjects = (selected) => {
        setSelectedSubjects((prev) => {
            const next = new Set(prev);
            filteredSubjects.forEach((id) => (selected ? next.add(id) : next.delete(id)));
            return next;
        });
    };
    const saveBlocked = outputGroups.length === 0 || selectedSubjects.size === 0 || Object.keys(nameErrors).length > 0;

    if (!bidsStructure) {
        return (
            <div className="bids-data-panel">
                <header className="bids-editor-header">
                    <div className="bids-eyebrow">
                        <i aria-hidden="true" />
                        BIDS dataset
                    </div>
                    <h2>Choose your dataset</h2>
                    <p>Load a BIDS folder to select subjects and images for your workflow.</p>
                </header>
                <div className="bids-editor-scroll">
                    <div className="bids-editor-content bids-dataset-start">
                        <h3>Start with a BIDS folder</h3>
                        <p>Select the folder containing dataset_description.json and your sub-* directories.</p>
                        <button type="button" className="bids-save" onClick={onChooseDirectory}>
                            Choose BIDS folder
                        </button>
                        <small>niBuild reads filenames and metadata locally. Image data is not uploaded.</small>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="bids-data-panel">
            <header className="bids-editor-header">
                <div className="bids-eyebrow">
                    <i aria-hidden="true" />
                    BIDS dataset
                </div>
                <h2>{bidsStructure.datasetName || 'BIDS Dataset'}</h2>
                <p>
                    {allSubjectIds.length} subjects · {allDatatypes.length} data types
                    {bidsStructure.bidsVersion && <span> · BIDS {bidsStructure.bidsVersion}</span>}
                </p>
            </header>

            <nav className="bids-editor-nav" aria-label="Dataset sections">
                {[
                    ['subjects', 'Subjects', `${selectedSubjects.size}/${allSubjectIds.length}`],
                    ['outputs', 'Images', outputGroups.length],
                    ['files', 'Selected inputs', resolvedPaths.length],
                ].map(([key, label, count]) => (
                    <button
                        key={key}
                        type="button"
                        aria-current={activeSection === key ? 'page' : undefined}
                        onClick={() => setActiveSection(key)}
                        aria-controls="bids-editor-section"
                    >
                        {label}
                        <span>{count}</span>
                    </button>
                ))}
            </nav>

            <div className="bids-editor-scroll" id="bids-editor-section" ref={scrollRef}>
                <div className="bids-editor-content">
                    {activeSection === 'subjects' && (
                        <section aria-label="Subjects">
                            <div className="bids-section-heading">
                                <div>
                                    <h3>Choose subjects</h3>
                                    <p>Use the same selection across all outputs.</p>
                                </div>
                                <span className="bids-count">{selectedSubjects.size} selected</span>
                            </div>
                            <input
                                type="search"
                                aria-label="Search subjects"
                                placeholder="Find a subject or participant detail…"
                                value={subjectSearch}
                                onChange={(e) => setSubjectSearch(e.target.value)}
                            />
                            <div className="bids-subject-toolbar">
                                <span>
                                    {filteredSubjects.length} {subjectSearch ? 'matching' : 'available'}
                                </span>
                                <div>
                                    <button type="button" onClick={() => setFilteredSubjects(true)}>
                                        {subjectSearch.trim() ? 'Select filtered' : 'Select all'}
                                    </button>
                                    <button type="button" onClick={() => setFilteredSubjects(false)}>
                                        {subjectSearch.trim() ? 'Deselect filtered' : 'Deselect all'}
                                    </button>
                                </div>
                            </div>
                            <div className="bids-subject-list">
                                {filteredSubjects.map((subId) => {
                                    const details = Object.entries(participants[subId] || {})
                                        .map(([key, value]) => `${key}: ${value}`)
                                        .join(' · ');
                                    return (
                                        <label
                                            key={subId}
                                            className={`bids-subject-row${selectedSubjects.has(subId) ? ' selected' : ''}`}
                                        >
                                            <input
                                                type="checkbox"
                                                aria-label={subId}
                                                checked={selectedSubjects.has(subId)}
                                                onChange={() => toggleSubject(subId)}
                                            />
                                            <span className="bids-subject-id">{subId}</span>
                                            <span className="bids-subject-details">{details}</span>
                                        </label>
                                    );
                                })}
                            </div>
                            {filteredSubjects.length === 0 && (
                                <div className="bids-empty-state">
                                    No subjects match “{subjectSearch}”. Try another search.
                                </div>
                            )}
                        </section>
                    )}

                    {activeSection === 'outputs' && (
                        <section aria-label="Images">
                            <div className="bids-section-heading">
                                <div>
                                    <h3>Images</h3>
                                    <p>Each output becomes a port on your BIDS node.</p>
                                </div>
                                <button
                                    type="button"
                                    className="bids-add-output"
                                    onClick={addGroup}
                                    disabled={selectedDataTypes.size === 0 || selectedSubjects.size === 0}
                                >
                                    + Add output
                                </button>
                            </div>
                            <div className="bids-datatypes" role="group" aria-label="Data types">
                                <span>Data types</span>
                                {allDatatypes.map((dt) => (
                                    <label
                                        key={dt}
                                        className={`bids-datatype-chip${selectedDataTypes.has(dt) ? ' selected' : ''}`}
                                        title={DATATYPE_DEFS[dt] || dt}
                                    >
                                        <input
                                            type="checkbox"
                                            aria-label={`Include ${dt}`}
                                            checked={selectedDataTypes.has(dt)}
                                            disabled={!datatypeAvailability.get(dt)}
                                            onChange={() => toggleDataType(dt)}
                                        />
                                        <code>{dt}</code>
                                        <small>
                                            {datatypeAvailability.get(dt) || 0}/{selectedSubjects.size}
                                        </small>
                                    </label>
                                ))}
                            </div>
                            {selectedSubjects.size === 0 && (
                                <div className="bids-notice">
                                    No subjects selected.{' '}
                                    <button type="button" onClick={() => setActiveSection('subjects')}>
                                        Choose subjects
                                    </button>
                                </div>
                            )}
                            {outputGroups.map((group, index) => {
                                const filters = availableFilters[group.datatype] || {};
                                const count = groupFileCounts[group.id] || 0;
                                const errorId = `bids-name-error-${group.id}`;
                                return (
                                    <article
                                        key={group.id}
                                        className="bids-image-section"
                                        aria-label={`Output ${index + 1}`}
                                    >
                                        <div className="bids-output-header">
                                            <label className="bids-output-name">
                                                Output name
                                                <input
                                                    value={group.label}
                                                    aria-label={`Output ${index + 1} name`}
                                                    aria-invalid={!!nameErrors[group.id]}
                                                    aria-describedby={nameErrors[group.id] ? errorId : undefined}
                                                    onChange={(e) => updateGroup(group.id, { label: e.target.value })}
                                                    placeholder="e.g. bold"
                                                />
                                            </label>
                                            <div className="bids-output-meta">
                                                <code>File[]</code>
                                                <span>
                                                    {count} {count === 1 ? 'file' : 'files'}
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                className="bids-remove-output"
                                                onClick={() => removeGroup(group.id)}
                                                aria-label={`Remove output ${index + 1}`}
                                                title="Remove output"
                                            >
                                                ×
                                            </button>
                                        </div>
                                        {nameErrors[group.id] && (
                                            <p className="bids-field-error" id={errorId} role="alert">
                                                {nameErrors[group.id]}
                                            </p>
                                        )}
                                        <div className="bids-output-filters">
                                            <label>
                                                Data type
                                                <select
                                                    aria-label={`Output ${index + 1} data type`}
                                                    value={group.datatype}
                                                    onChange={(e) => {
                                                        const datatype = e.target.value;
                                                        updateGroup(group.id, {
                                                            datatype,
                                                            suffix: availableFilters[datatype]?.suffixes[0] || '',
                                                            task: 'all',
                                                            run: 'all',
                                                        });
                                                    }}
                                                >
                                                    {[...selectedDataTypes].sort().map((dt) => (
                                                        <option key={dt} value={dt}>
                                                            {dt}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label>
                                                Image suffix
                                                <select
                                                    aria-label={`Output ${index + 1} suffix`}
                                                    value={group.suffix}
                                                    onChange={(e) => updateGroup(group.id, { suffix: e.target.value })}
                                                >
                                                    {[...new Set([group.suffix, ...(filters.suffixes || [])])]
                                                        .filter(Boolean)
                                                        .map((suffix) => (
                                                            <option key={suffix} value={suffix}>
                                                                {suffix}
                                                            </option>
                                                        ))}
                                                </select>
                                            </label>
                                            {group.datatype === 'func' &&
                                                ((filters.tasks || []).length > 0 || group.task !== 'all') && (
                                                    <label>
                                                        Task
                                                        <select
                                                            aria-label={`Output ${index + 1} task`}
                                                            value={group.task}
                                                            onChange={(e) =>
                                                                updateGroup(group.id, { task: e.target.value })
                                                            }
                                                        >
                                                            <option value="all">All tasks</option>
                                                            {[...new Set([...(filters.tasks || []), group.task])]
                                                                .filter((task) => task !== 'all')
                                                                .map((task) => (
                                                                    <option key={task} value={task}>
                                                                        {task}
                                                                    </option>
                                                                ))}
                                                        </select>
                                                    </label>
                                                )}
                                            {((filters.runs || []).length > 1 || group.run !== 'all') && (
                                                <label>
                                                    Run
                                                    <select
                                                        aria-label={`Output ${index + 1} run`}
                                                        value={group.run}
                                                        onChange={(e) => updateGroup(group.id, { run: e.target.value })}
                                                    >
                                                        <option value="all">All runs</option>
                                                        {[...new Set([...(filters.runs || []), group.run])]
                                                            .filter((run) => run !== 'all')
                                                            .map((run) => (
                                                                <option key={run} value={run}>
                                                                    {run}
                                                                </option>
                                                            ))}
                                                    </select>
                                                </label>
                                            )}
                                        </div>
                                        {SUFFIX_DEFS[group.suffix] && (
                                            <p className="bids-suffix-description">{SUFFIX_DEFS[group.suffix]}</p>
                                        )}
                                        {group.datatype === 'func' && group.suffix === 'bold' && (
                                            <label className="bids-events-toggle">
                                                <input
                                                    type="checkbox"
                                                    checked={group.includeEvents}
                                                    onChange={(e) =>
                                                        updateGroup(group.id, { includeEvents: e.target.checked })
                                                    }
                                                />
                                                <span>
                                                    Include event files
                                                    <small>
                                                        Expose matching events.tsv files as a companion output.
                                                    </small>
                                                </span>
                                            </label>
                                        )}
                                        {count === 0 && (
                                            <p className="bids-match-warning">
                                                No images match these filters and selected subjects.
                                            </p>
                                        )}
                                    </article>
                                );
                            })}
                            {outputGroups.length === 0 && (
                                <div className="bids-empty-state">
                                    Choose a data type, then add an output to define the files your workflow will use.
                                </div>
                            )}
                        </section>
                    )}

                    {activeSection === 'files' && (
                        <section aria-label="Matching files">
                            <div className="bids-section-heading">
                                <div>
                                    <h3>Selected inputs</h3>
                                    <p>Image paths grouped by output. Companion event files are not listed here.</p>
                                </div>
                            </div>
                            <input
                                type="search"
                                aria-label="Search matching files"
                                placeholder="Find a path or output…"
                                value={pathSearch}
                                onChange={(e) => {
                                    setPathSearch(e.target.value);
                                    setPreviewLimit(100);
                                }}
                            />
                            <div className="bids-subject-toolbar">
                                <span>
                                    {filteredPaths.length} {pathSearch ? 'matching' : 'image'} paths
                                </span>
                            </div>
                            <div className="bids-file-list">
                                {filteredPaths.slice(0, previewLimit).map((entry, index) => (
                                    <div className="bids-file-row" key={`${entry.groupId}-${entry.path}-${index}`}>
                                        <code className="bids-file-output">{entry.group}</code>
                                        <code>{entry.path}</code>
                                    </div>
                                ))}
                            </div>
                            {filteredPaths.length > previewLimit && (
                                <button
                                    type="button"
                                    className="bids-load-more"
                                    onClick={() => setPreviewLimit((limit) => limit + 100)}
                                >
                                    Show more ({filteredPaths.length - previewLimit} remaining)
                                </button>
                            )}
                            {filteredPaths.length === 0 && (
                                <div className="bids-empty-state">
                                    {pathSearch
                                        ? 'No paths match your search.'
                                        : 'No images match the current subjects and output filters.'}
                                </div>
                            )}
                        </section>
                    )}
                </div>
            </div>

            <footer className="bids-editor-footer">
                <span className="bids-footer-summary" aria-live="polite">
                    {Object.keys(nameErrors).length
                        ? 'Check output names before saving'
                        : `${selectedSubjects.size} subjects · ${outputGroups.length} outputs`}
                </span>
                <div>
                    <button type="button" onClick={onCancel}>
                        Cancel
                    </button>
                    <button type="button" className="bids-save" onClick={handleSave} disabled={saveBlocked}>
                        Save to workflow
                    </button>
                </div>
            </footer>
        </div>
    );
}

export default BIDSDataPanel;
