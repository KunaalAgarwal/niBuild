"""Write a synthetic stand-in for fMRIPrep output, for test_fmripost_aroma.sh.

    python make_fmriprep_derivatives.py DERIVATIVES_DIR RAW_DIR [VOLUMES]

A real fMRIPrep run takes hours, so the test of fMRIPost-AROMA reads this instead.
It is not real data: one BOLD run (sub-01, task-rest) on the MNI152NLin6Asym 2 mm
grid, made of the template image, a few sources with their own time courses, and
noise. DERIVATIVES_DIR gets what fMRIPost-AROMA reads from fMRIPrep output: the
series in MNI152NLin6Asym:res-2, its brain mask, its sidecar and a confounds table.
RAW_DIR gets the same series under its raw name, for the mode that takes a raw
dataset together with the fMRIPrep folder.

Run with the Python of the fMRIPost-AROMA image, which has numpy, nibabel and the
template. The dataset_description.json files are written last: their presence says
that a folder is complete.
"""

import json
import os
import sys
from pathlib import Path

import nibabel as nib
import numpy as np

SUBJECT = 'sub-01'
TASK = 'rest'
REPETITION_TIME = 2.0
SPACE = 'space-MNI152NLin6Asym_res-2'
# Centres of the sources, in voxels of the 91 x 109 x 91 grid
SOURCE_CENTRES = [(30, 60, 40), (60, 60, 40), (45, 30, 45), (45, 80, 35), (45, 55, 60), (25, 40, 30)]
SOURCE_WIDTH = 4.0  # voxels


def write_json(path, content):
    path.write_text(json.dumps(content, indent=2) + '\n')


def main():
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    derivatives = Path(sys.argv[1])
    raw = Path(sys.argv[2])
    volumes = int(sys.argv[3]) if len(sys.argv) == 4 else 40

    templates = Path(os.environ.get('TEMPLATEFLOW_HOME', '/home/fmripost_aroma/.cache/templateflow'))
    template_dir = templates / 'tpl-MNI152NLin6Asym'
    template = nib.load(template_dir / 'tpl-MNI152NLin6Asym_res-02_T1w.nii.gz')
    mask_img = nib.load(template_dir / 'tpl-MNI152NLin6Asym_res-02_desc-brain_mask.nii.gz')
    base = np.asanyarray(template.dataobj).astype(np.float32)
    mask = np.asanyarray(mask_img.dataobj) > 0

    # A fixed seed: the same files every time
    rng = np.random.default_rng(7)
    data = np.repeat(base[..., None], volumes, axis=3)
    data += rng.normal(0, 0.01 * base.max(), size=data.shape).astype(np.float32)
    grid = np.meshgrid(*[np.arange(size) for size in base.shape], indexing='ij')
    for centre in SOURCE_CENTRES:
        distance2 = sum((axis - c) ** 2 for axis, c in zip(grid, centre))
        blob = np.exp(-distance2 / (2 * SOURCE_WIDTH**2)).astype(np.float32)
        # Laplace-distributed, because ICA separates sources that are not Gaussian
        course = rng.laplace(0, 1, size=volumes).astype(np.float32)
        data += 0.05 * base.max() * blob[..., None] * course[None, None, None, :]
    data *= mask[..., None]

    header = template.header.copy()
    header.set_data_dtype(np.float32)
    bold = nib.Nifti1Image(data, template.affine, header)
    bold.header.set_zooms((2.0, 2.0, 2.0, REPETITION_TIME))
    bold.header.set_xyzt_units('mm', 'sec')

    # Head motion: a slow drift, with the framewise displacement fMRIPrep derives from it
    columns = ['trans_x', 'trans_y', 'trans_z', 'rot_x', 'rot_y', 'rot_z']
    motion = np.cumsum(rng.normal(0, 0.02, size=(volumes, 6)), axis=0)
    motion[:, 3:] *= 0.01
    steps = np.abs(np.diff(motion, axis=0))
    displacement = steps[:, :3].sum(axis=1) + 50.0 * steps[:, 3:].sum(axis=1)
    rows = ['\t'.join(columns + ['framewise_displacement'])]
    for index, row in enumerate(motion):
        fd = 'n/a' if index == 0 else f'{displacement[index - 1]:.6f}'
        rows.append('\t'.join([f'{value:.6f}' for value in row] + [fd]))

    func = derivatives / SUBJECT / 'func'
    func.mkdir(parents=True, exist_ok=True)
    stem = f'{SUBJECT}_task-{TASK}'
    nib.save(bold, func / f'{stem}_{SPACE}_desc-preproc_bold.nii.gz')
    nib.save(
        nib.Nifti1Image(mask.astype(np.uint8), template.affine),
        func / f'{stem}_{SPACE}_desc-brain_mask.nii.gz',
    )
    write_json(
        func / f'{stem}_{SPACE}_desc-preproc_bold.json',
        {'RepetitionTime': REPETITION_TIME, 'SkullStripped': False, 'TaskName': TASK},
    )
    (func / f'{stem}_desc-confounds_timeseries.tsv').write_text('\n'.join(rows) + '\n')

    raw_func = raw / SUBJECT / 'func'
    raw_func.mkdir(parents=True, exist_ok=True)
    nib.save(bold, raw_func / f'{stem}_bold.nii.gz')
    write_json(raw_func / f'{stem}_bold.json', {'RepetitionTime': REPETITION_TIME, 'TaskName': TASK})

    write_json(
        derivatives / 'dataset_description.json',
        {
            'Name': 'fMRIPrep output (synthetic, for tests)',
            'BIDSVersion': '1.9.0',
            'DatasetType': 'derivative',
            'GeneratedBy': [{'Name': 'fMRIPrep', 'Version': '25.2.8'}],
        },
    )
    write_json(
        raw / 'dataset_description.json',
        {'Name': 'Raw dataset (synthetic, for tests)', 'BIDSVersion': '1.9.0', 'DatasetType': 'raw'},
    )
    print(f'{volumes} volumes on a {base.shape} grid, {int(mask.sum())} brain voxels')
    print(f'fMRIPrep stand-in: {derivatives}')
    print(f'raw stand-in:      {raw}')


if __name__ == '__main__':
    main()
