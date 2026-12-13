#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mri_robust_template
# Construct robust, unbiased average template from multiple volumes

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mri_robust_template'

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

stdout: mri_robust_template.log
stderr: mri_robust_template.log

inputs:
  subjects_dir:
    type: Directory
    label: FreeSurfer SUBJECTS_DIR
  fs_license:
    type: File
    label: FreeSurfer license file

  # Required inputs
  mov:
    type: File[]
    label: Input movable volumes
    inputBinding:
      prefix: --mov
      position: 1
  template:
    type: string
    label: Output template volume
    inputBinding:
      prefix: --template
      position: 2

  # Robustness options
  auto_detect_sensitivity:
    type: ['null', boolean]
    label: Auto-detect sensitivity for outlier rejection
    inputBinding:
      prefix: --satit
  intensity_scaling:
    type: ['null', boolean]
    label: Adjust intensity scales
    inputBinding:
      prefix: --iscale
  fixed_timepoint:
    type: ['null', boolean]
    label: Map everything to first input (no template iterations)
    inputBinding:
      prefix: --fixtp
  no_iteration:
    type: ['null', boolean]
    label: Do not iterate (compute mean or median directly)
    inputBinding:
      prefix: --noit

  # Resampling / averaging
  average:
    type:
      - 'null'
      - type: enum
        symbols: ['1', '2']
    label: Averaging method (1=mean, 2=median)
    inputBinding:
      prefix: --average
  subsample_threshold:
    type: ['null', int]
    label: Subsample volumes if voxel count exceeds threshold
    inputBinding:
      prefix: --subsample

  # Transform outputs
  lta:
    type: ['null', string]
    label: Output LTA transform prefix
    inputBinding:
      prefix: --lta
  ixforms:
    type: ['null', 'File[]']
    label: Initial transform files (LTA)
    inputBinding:
      prefix: --ixforms

  # Masking
  mask_file:
    type: ['null', File]
    label: Mask volume for template region
    inputBinding:
      prefix: --mask

  # Weights
  weights:
    type: ['null', string]
    label: Output weights volume prefix
    inputBinding:
      prefix: --weights

  # Additional options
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
  no_init:
    type: ['null', boolean]
    label: Skip initial registration
    inputBinding:
      prefix: --noinit

outputs:
  out_file:
    type: File
    outputBinding:
      glob: $(inputs.template)
  out_lta:
    type: File[]
    outputBinding:
      glob: "*.lta"
  log:
    type: File
    outputBinding:
      glob: mri_robust_template.log
