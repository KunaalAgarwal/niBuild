"""Check the portable resolver without downloading imaging data or installing Python packages."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / 'public/scripts/resolve_bids.py'
spec = importlib.util.spec_from_file_location('resolve_bids', SCRIPT)
resolver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resolver)


class ResolverCases(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        folder = self.root / 'sub-01' / 'ses-pre' / 'func'
        folder.mkdir(parents=True)
        stem = 'sub-01_ses-pre_task-rest_run-01'
        self.nifti = folder / (stem + '_bold.nii.gz')
        self.nifti.touch()
        self.sidecar = folder / (stem + '_bold.json')
        self.sidecar.write_text(json.dumps({'RepetitionTime': 1.5, 'Unused': True}))
        self.events = folder / (stem + '_events.tsv')
        self.events.touch()
        self.selector = {'datatype': 'func', 'suffix': 'bold', 'subjects': ['sub-01'], 'sessions': ['ses-pre'],
                         'task': 'rest', 'run': ['01'], 'include_events': True,
                         'extract_sidecar_params': ['RepetitionTime', 'Unused']}

    def tearDown(self):
        self.temp.cleanup()

    def test_companions_and_directory(self):
        query = {'selections': {'bids_directory': self.selector}, 'input_bindings': {'bids_directory': 'rest'},
                 'declared_inputs': ['dataset', 'rest', 'rest_events', 'repetition_time'], 'directory_input': 'dataset'}
        values, errors, warnings = resolver.resolve_queries(self.root, query, self.root)
        self.assertEqual((errors, warnings), ([], []))
        self.assertEqual(values, {'dataset': {'class': 'Directory', 'path': '.'},
                                  'rest': [{'class': 'File', 'path': str(self.nifti.relative_to(self.root))}],
                                  'rest_events': [{'class': 'File', 'path': str(self.events.relative_to(self.root))}],
                                  'repetition_time': 1.5})
        self.sidecar.write_text('["not an object"]')
        self.assertIn('Expected a JSON object', str(resolver.resolve_queries(self.root, query)[1]))

    def test_legacy_query_and_conflicting_metadata(self):
        values, errors, _ = resolver.resolve_queries(self.root, {'selections': {'rest': self.selector}})
        self.assertFalse(errors)
        self.assertEqual(set(values), {'rest', 'rest_events', 'repetition_time', 'unused'})
        query = {'selections': {'group': self.selector}, 'input_bindings': {'group': 'repetition_time'},
                 'declared_inputs': ['repetition_time']}
        self.assertIn('Conflicting BIDS assignments', str(resolver.resolve_queries(self.root, query)[1]))

    def test_wire_free_draft_and_job_merge(self):
        # An unwired selector isn't a required runtime dataset input.
        values, errors, _ = resolver.resolve_queries(self.root, {
            'selections': {'unbound': {'datatype': 'dwi', 'suffix': 'dwi'}},
            'input_bindings': {}, 'declared_inputs': [], 'directory_input': None})
        self.assertEqual((values, errors), ({}, []))
        job = self.root / 'job.yml'
        untouched = '# Author note\nkeep:\n  nested:\n    - "01"\nempty: []\nflag: false\n'
        job.write_text(untouched + 'wired:\n  class: File\n  path: "sample"\n')
        replacement = {'wired': {'class': 'File', 'path': 'a #title: "example"'}}
        resolver.write_job_yml(replacement, job, job)
        saved = job.read_text()
        self.assertTrue(saved.startswith(untouched))
        self.assertEqual(json.loads(saved.split('"wired": ')[1]), replacement['wired'])
        resolver.write_job_yml(replacement, job, job)
        self.assertEqual(job.read_text(), saved)


if __name__ == '__main__':
    unittest.main()
