#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mri_robust_register
# Robust, inverse-consistent registration of two volumes

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mri_robust_register'

hints:
  DockerRequirement:
    dockerPull: freesurfer/freesurfer:7.4.1

requirements:
  EnvVarRequirement:
    envDef:
      - envName: SUBJECTS_DIR
        envValue: $(inputs.subjects_dir.path)
      - envName: FS_LICENSE
        envValue: $(inputs.fs_license.path)

stdout: mri_robust_register.log
stderr: mri_robust_register.log

inputs:
  subjects_dir:
    type: Directory
    label: FreeSurfer SUBJECTS_DIR
  fs_license:
    type: File
    label: FreeSurfer license file

  # Required inputs
  mov:
    type: File
    label: Moving (source) volume
    inputBinding:
      prefix: --mov
      position: 1
  dst:
    type: File
    label: Destination (target) volume
    inputBinding:
      prefix: --dst
      position: 2
  lta:
    type: string
    label: Output LTA transform file
    inputBinding:
      prefix: --lta
      position: 3

  # Output options
  mapmov:
    type: ['null', string]
    label: Output resampled moving volume
    inputBinding:
      prefix: --mapmov
  mapmovhdr:
    type: ['null', string]
    label: Output moving volume mapped via header only
    inputBinding:
      prefix: --mapmovhdr
  weights:
    type: ['null', string]
    label: Output weights volume
    inputBinding:
      prefix: --weights

  # Robustness: the robust cost functions (ROB, the default, and ROBENT) need one of the two
  satit:
    type: ['null', boolean]
    label: Auto-detect sensitivity for outlier rejection
    doc: With the default cost function the tool needs either this or sat.
    inputBinding:
      prefix: --satit
  sat:
    type: ['null', double]
    label: Outlier sensitivity, set by hand (e.g. 4.685)
    doc: With the default cost function the tool needs either this or satit. Higher values mean less sensitivity.
    inputBinding:
      prefix: --sat
  iscale:
    type: ['null', boolean]
    label: Estimate and correct intensity scale factor
    inputBinding:
      prefix: --iscale
  iscaleout:
    type: ['null', string]
    label: Output intensity scale factor file
    inputBinding:
      prefix: --iscaleout

  # Cost function
  cost:
    type:
      - 'null'
      - type: enum
        symbols: [ROB, ROBENT, MI, NMI, SB, ECC, NCC, SCR, LS]
    label: Cost function
    inputBinding:
      prefix: --cost

  # Registration
  nosym:
    type: ['null', boolean]
    label: Do not use symmetric registration
    inputBinding:
      prefix: --nosym
  affine:
    type: ['null', boolean]
    label: Use affine registration (12 DOF instead of 6)
    inputBinding:
      prefix: --affine
  ixform:
    type: ['null', File]
    label: Initial transform file (LTA)
    inputBinding:
      prefix: --ixform

  # Convergence
  maxit:
    type: ['null', int]
    label: Maximum number of iterations
    inputBinding:
      prefix: --maxit
  highit:
    type: ['null', int]
    label: Max iterations at highest resolution
    inputBinding:
      prefix: --highit
  epsit:
    type: ['null', double]
    label: Convergence threshold
    inputBinding:
      prefix: --epsit
  subsample:
    type: ['null', int]
    label: Subsample if voxel count exceeds threshold
    inputBinding:
      prefix: --subsample

  # Masking
  mask_mov:
    type: ['null', File]
    label: Mask for moving volume
    inputBinding:
      prefix: --maskmov
  mask_dst:
    type: ['null', File]
    label: Mask for destination volume
    inputBinding:
      prefix: --maskdst

  # Other
  no_init:
    type: ['null', boolean]
    label: Skip initial registration
    inputBinding:
      prefix: --noinit
  verbose:
    type: ['null', int]
    label: Verbosity level (0-2)
    inputBinding:
      prefix: --verbose

outputs:
  out_lta:
    type: File
    outputBinding:
      glob: $(inputs.lta)
  out_mapmov:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.mapmov)
  out_mapmovhdr:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.mapmovhdr)
  out_weights:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.weights)
  out_iscale:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.iscaleout)
  log:
    type: File
    outputBinding:
      glob: mri_robust_register.log
