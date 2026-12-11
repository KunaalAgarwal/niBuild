#!/usr/bin/env python3
"""
resolve_bids.py - BIDS dataset resolver for CWL workflows.

Reads bids_query.json and walks a BIDS directory to produce concrete
file paths for a CWL job input file.

Usage:
    python3 resolve_bids.py --bids-dir /path/to/bids --query bids_query.json --job job.yml --output job.yml

When --job is provided, the existing job file is read first and BIDS-resolved
keys are merged on top, preserving all pre-configured scalar parameters.

Dependencies: Python 3.6+ standard library only.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path

# BIDS entity keys in specification order
ENTITY_KEYS = [
    'sub', 'ses', 'task', 'acq', 'ce', 'rec', 'dir', 'run',
    'mod', 'echo', 'flip', 'inv', 'mt', 'part', 'proc',
    'space', 'split', 'recording', 'chunk',
]

ENTITY_PATTERN = re.compile(
    r'(?:^|_)(' + '|'.join(ENTITY_KEYS) + r')-([a-zA-Z0-9]+)'
)

NIFTI_PATTERN = re.compile(r'\.(nii\.gz|nii)$')
DATATYPE_NAMES = {'anat', 'func', 'dwi', 'fmap', 'perf'}


def parse_bids_filename(filename):
    """Extract BIDS entities and suffix from a filename.

    Returns dict with 'entities', 'suffix', 'extension' or None if not parseable.
    """
    m = NIFTI_PATTERN.search(filename)
    if not m:
        return None

    extension = '.' + m.group(1)
    stem = filename[:m.start()]

    entities = {}
    last_end = 0
    for match in ENTITY_PATTERN.finditer(stem):
        entities[match.group(1)] = match.group(2)
        last_end = match.end()

    remaining = stem[last_end:]
    suffix_match = re.search(r'(?:^|_)([a-zA-Z0-9]+)$', remaining)
    suffix = suffix_match.group(1) if suffix_match else None

    if not suffix:
        return None
    return {'entities': entities, 'suffix': suffix, 'extension': extension}


def find_sidecar(nifti_path):
    """Find the JSON sidecar for a NIfTI file."""
    json_path = NIFTI_PATTERN.sub('.json', str(nifti_path))
    if os.path.isfile(json_path):
        return json_path
    return None


def extract_sidecar_params(sidecar_path, param_names):
    """Read specified parameters from a BIDS sidecar JSON file."""
    if not sidecar_path or not os.path.isfile(sidecar_path):
        return {}
    try:
        with open(sidecar_path) as f:
            data = json.load(f)
        if not isinstance(data, dict):
            raise ValueError('Expected a JSON object in sidecar ' + str(sidecar_path))
        return {k: data[k] for k in param_names if k in data}
    except (json.JSONDecodeError, IOError):
        return {}


def matches_selection(parsed, selection):
    """Check if a parsed BIDS filename matches a selection query."""
    if 'suffix' in selection and parsed['suffix'] != selection['suffix']:
        return False

    entities = parsed['entities']

    # Check task filter
    if 'task' in selection and selection['task'] != 'all':
        if entities.get('task') != selection['task']:
            return False

    # Check run filter
    if 'run' in selection and selection['run'] != 'all':
        run_val = selection['run']
        if isinstance(run_val, list):
            if entities.get('run') not in run_val:
                return False
        elif entities.get('run') != run_val:
            return False

    # Check acquisition filter
    if 'acq' in selection and selection['acq'] != 'all':
        if entities.get('acq') != selection['acq']:
            return False

    return True


def find_matching_files(bids_dir, selection):
    """Walk bids_dir and return files matching a single selection query.

    Returns list of dicts with 'path', 'entities', 'suffix', 'sidecar_path'.
    """
    bids_dir = Path(bids_dir)
    def safe_component(name):
        return isinstance(name, str) and name not in ('', '.', '..') and '/' not in name and '\\' not in name

    datatype = selection.get('datatype')
    if not datatype:
        return [], ['Selection missing required "datatype" field.']

    if not safe_component(datatype):
        return [], ['Datatype must be a directory name.']
    for field in ('subjects', 'sessions'):
        values = selection.get(field, 'all')
        if values != 'all' and (not isinstance(values, list) or not all(safe_component(x) for x in values)):
            return [], [f'Invalid {field} filter.']

    # Determine which subjects to scan
    subjects_spec = selection.get('subjects', 'all')
    if subjects_spec == 'all':
        subject_dirs = sorted([
            d for d in bids_dir.iterdir()
            if d.is_dir() and d.name.startswith('sub-')
        ])
    else:
        subject_dirs = []
        for sub_id in subjects_spec:
            sub_dir = bids_dir / sub_id
            if sub_dir.is_dir():
                subject_dirs.append(sub_dir)
            else:
                return [], [f'Subject directory not found: {sub_id}']

    # Determine sessions
    sessions_spec = selection.get('sessions', 'all')

    matched = []
    errors = []

    for sub_dir in subject_dirs:
        # Find session directories or use root
        if sessions_spec == 'all':
            ses_dirs = sorted([
                d for d in sub_dir.iterdir()
                if d.is_dir() and d.name.startswith('ses-')
            ])
            ses_dirs.insert(0, sub_dir)  # Include directly stored images as well.
        else:
            ses_dirs = []
            for ses_id in sessions_spec:
                ses_dir = sub_dir if ses_id == '_nosession' else sub_dir / ses_id
                if ses_dir.is_dir():
                    ses_dirs.append(ses_dir)

        for ses_dir in ses_dirs:
            dt_dir = ses_dir / datatype
            if not dt_dir.is_dir():
                continue

            for fpath in sorted(dt_dir.iterdir()):
                if not fpath.is_file():
                    continue
                parsed = parse_bids_filename(fpath.name)
                if not parsed:
                    continue
                if not matches_selection(parsed, selection):
                    continue

                entry = {
                    'path': str(fpath),
                    'entities': parsed['entities'],
                    'suffix': parsed['suffix'],
                }

                sidecar = find_sidecar(fpath)
                if sidecar:
                    entry['sidecar_path'] = sidecar

                matched.append(entry)

    return matched, errors


def make_relative_path(filepath, relative_to):
    """Convert an absolute path to be relative to a base directory.

    Falls back to the original path if relative computation fails
    (e.g. cross-drive paths on Windows).
    """
    try:
        rel = os.path.relpath(filepath, relative_to)
        return rel.replace('\\', '/')  # Normalize to forward slashes for CWL
    except ValueError:
        return filepath


def find_events_file(nifti_path):
    """Find the events TSV paired with a BOLD NIfTI file."""
    if not re.search(r'_bold\.(nii\.gz|nii)$', str(nifti_path)):
        return None
    events_path = re.sub(r'_bold\.(nii\.gz|nii)$', '_events.tsv', str(nifti_path))
    if os.path.isfile(events_path):
        return events_path
    return None


def resolve_queries(bids_dir, query, relative_to=None):
    """Resolve all selection queries against a BIDS directory.

    When relative_to is provided, file paths are made relative to that directory.
    Returns (resolved_dict, errors, warnings).
    """
    selections = query.get('selections', {})
    image_bindings = query.get('input_bindings')
    declared = query.get('declared_inputs')
    resolved = {}
    all_errors = []
    all_warnings = []

    def put(name, value):
        if name is None or (declared is not None and name not in declared):
            return
        if name in resolved and resolved[name] != value:
            all_errors.append(f'Conflicting BIDS assignments to CWL input "{name}".')
        else:
            resolved[name] = value

    def snake(key):
        return re.sub(r'(?<!^)(?=[A-Z])', '_', key).lower()

    root = os.path.abspath(bids_dir)
    put(query.get('directory_input'), {
        'class': 'Directory', 'path': make_relative_path(root, relative_to) if relative_to else root
    })
    for key, selection in selections.items():
        target = key if image_bindings is None else image_bindings.get(key)
        event_target = (target or key) + '_events'
        # Resolve unwired selections only when they can populate a declared companion input.
        if target is None and declared is not None and not (
            (selection.get('include_events') and event_target in declared)
            or any(snake(k) in declared for k in selection.get('extract_sidecar_params', []))
        ):
            continue
        matched, errors = find_matching_files(bids_dir, selection)
        all_errors.extend(errors)

        if not matched and not errors:
            all_errors.append(
                f'Query "{key}" matched 0 files in {bids_dir}. '
                f'Check that datatype={selection.get("datatype")} and '
                f'suffix={selection.get("suffix")} exist in the dataset.'
            )
            continue

        # Build file list
        file_entries = []
        for m in matched:
            path = make_relative_path(m['path'], relative_to) if relative_to else m['path']
            file_entries.append({'class': 'File', 'path': path})

        put(target, file_entries)

        # Handle events file pairing
        if selection.get('include_events') and (declared is None or event_target in declared):
            events_entries = []
            for m in matched:
                events_path = find_events_file(m['path'])
                if events_path:
                    evt_path = make_relative_path(events_path, relative_to) if relative_to else events_path
                    events_entries.append({'class': 'File', 'path': evt_path})
                else:
                    all_warnings.append(
                        f'No events TSV found for {os.path.basename(m["path"])}'
                    )
            if events_entries:
                put(event_target, events_entries)

        # Handle sidecar parameter extraction
        extract_params = selection.get('extract_sidecar_params', [])
        if extract_params and matched:
            # Use the first file's sidecar as representative
            first_sidecar = matched[0].get('sidecar_path')
            try:
                params = extract_sidecar_params(first_sidecar, extract_params)
            except ValueError as exc:
                all_errors.append(str(exc))
                continue
            for param_name, param_value in params.items():
                put(snake(param_name), param_value)

    return resolved, all_errors, all_warnings


def write_job_yml(resolved, output_path, job_path=None):
    """Preserve unrelated YAML blocks in the exported job, including nested values and comments."""
    existing = ''
    if job_path and os.path.isfile(job_path):
        with open(job_path) as f:
            existing = f.read()
    kept = []
    if existing.lstrip().startswith('{'):
        # A JSON object (including a previous JSON job) is also valid CWL job YAML.
        doc = json.loads(existing)
        doc.update(resolved)
        content = json.dumps(doc, indent=2, ensure_ascii=False) + '\n'
    else:
        skip = False
        for line in existing.splitlines(keepends=True):
            if line.startswith('...') and line.strip() == '...':
                continue
            # niBuild's compiler emits a block mapping with one identifier per top-level key.
            match = re.match(r"^(['\"]?)([a-zA-Z_][a-zA-Z_0-9.-]*)\1:(?:\s|$)", line)
            if match:
                skip = match.group(2) in resolved
            if not skip:
                kept.append(line)
        content = ''.join(kept).rstrip('\n')
        if content:
            content += '\n'
        # JSON flow-style values are valid YAML and quote paths and sidecar strings losslessly.
        for key, value in resolved.items():
            content += json.dumps(key, ensure_ascii=False) + ': ' + json.dumps(value, ensure_ascii=False) + '\n'
    with open(output_path, 'w') as f:
        f.write(content)


def main():
    parser = argparse.ArgumentParser(
        description='Resolve BIDS queries to CWL job inputs'
    )
    parser.add_argument(
        '--bids-dir', required=True, action='append',
        help='Dataset root. For a manifest, repeat --bids-dir slot=/path for each slot.'
    )
    parser.add_argument(
        '--query', required=True,
        help='Path to bids_query.json file'
    )
    parser.add_argument(
        '--job', default=None,
        help='Path to existing job.yml to merge into (preserves scalar parameters)'
    )
    parser.add_argument(
        '--output', default=None,
        help='Output job.yml path (defaults to --job path if provided)'
    )
    parser.add_argument(
        '--relative-to', default=None, dest='relative_to',
        help='Make file paths relative to this directory (typically the output file directory). '
             'If not provided, absolute paths are used.'
    )
    args = parser.parse_args()

    # Determine output path
    output_path = args.output or args.job
    if not output_path:
        print('Error: --output or --job is required', file=sys.stderr)
        sys.exit(1)

    # Read query
    try:
        with open(args.query) as f:
            query = json.load(f)
    except (json.JSONDecodeError, IOError) as e:
        print(f'Error reading query file: {e}', file=sys.stderr)
        sys.exit(1)

    # Resolve (relative_to makes paths relative to a base directory for portability)
    relative_to = os.path.realpath(args.relative_to) if args.relative_to else None
    resolved, errors, warnings = {}, [], []
    try:
        if 'datasets' in query:
            if query.get('version') != 1:
                raise ValueError('Unsupported BIDS manifest version.')
            roots = {}
            for item in args.bids_dir:
                slot, sep, root = item.partition('=')
                if not sep or not root or slot in roots:
                    raise ValueError('Use --bids-dir slot=/path exactly once per manifest slot.')
                roots[slot] = root
            wanted = [entry['slot'] for entry in query['datasets']]
            if sorted(roots) != sorted(wanted):
                raise ValueError('Supply these BIDS slots: ' + ', '.join(wanted))
            tasks = []
            base = os.path.dirname(os.path.abspath(args.query))
            for entry in query['datasets']:
                qpath = os.path.realpath(os.path.join(base, entry['queryFile']))
                if os.path.commonpath([os.path.realpath(base), qpath]) != os.path.realpath(base):
                    raise ValueError('BIDS query file must be inside the manifest directory.')
                with open(qpath) as f:
                    tasks.append((roots[entry['slot']], json.load(f)))
        else:
            if len(args.bids_dir) != 1:
                raise ValueError('A single-node query takes one --bids-dir directory.')
            tasks = [(args.bids_dir[0], query)]

        for root, task in tasks:
            if not os.path.isdir(root):
                raise ValueError('BIDS directory not found: ' + root)
            if not os.path.isfile(os.path.join(root, 'dataset_description.json')):
                warnings.append('No dataset_description.json found at ' + root)
            values, task_errors, task_warnings = resolve_queries(os.path.realpath(root), task, relative_to)
            errors.extend(task_errors)
            warnings.extend(task_warnings)
            for key, value in values.items():
                if key in resolved and resolved[key] != value:
                    errors.append(f'Conflicting BIDS assignments to CWL input "{key}".')
                else:
                    resolved[key] = value
    except (OSError, KeyError, TypeError, ValueError) as exc:
        errors.append(str(exc))

    for w in warnings:
        print(f'Warning: {w}', file=sys.stderr)

    if errors:
        for e in errors:
            print(f'Error: {e}', file=sys.stderr)
        sys.exit(1)

    # Preserve non-BIDS values in the template, even for a same-file update.
    try:
        write_job_yml(resolved, output_path, args.job)
    except (OSError, ValueError) as exc:
        print(f'Error writing job: {exc}', file=sys.stderr)
        sys.exit(1)

    total_files = sum(
        len(v) for v in resolved.values() if isinstance(v, list)
    )
    print(f'Resolved {total_files} files to {output_path}')


if __name__ == '__main__':
    main()
