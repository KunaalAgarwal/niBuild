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

  # Robustness options: the tool needs one of the two sensitivity inputs
  auto_detect_sensitivity:
    type: ['null', boolean]
    label: Auto-detect sensitivity for outlier rejection
    doc: The tool needs either this or sat.
    inputBinding:
      prefix: --satit
  sat:
    type: ['null', double]
    label: Outlier sensitivity, set by hand (e.g. 4.685)
    doc: The tool needs either this or auto_detect_sensitivity. Higher values mean less sensitivity.
    inputBinding:
      prefix: --sat
  intensity_scaling:
    type: ['null', boolean]
    label: Adjust intensity scales
    inputBinding:
      prefix: --iscale
  fixed_timepoint:
    type: ['null', boolean]
    label: Map everything to the initial time point (see inittp)
    inputBinding:
      prefix: --fixtp
  no_iteration:
    type: ['null', boolean]
    label: Do not iterate (compute mean or median directly)
    inputBinding:
      prefix: --noit

  inittp:
    type: ['null', int]
    label: Time point used for the spatial initialization (1 = first input; 0 = no initialization)
    inputBinding:
      prefix: --inittp

  # Resampling / averaging
  average:
    type: ['null', int]
    label: Build the template from the mean (0) or the median (1, the default)
    inputBinding:
      prefix: --average
  subsample_threshold:
    type: ['null', int]
    label: Subsample volumes if voxel count exceeds threshold
    inputBinding:
      prefix: --subsample

  # Per-input outputs: one file name for each input volume, in the same order
  lta:
    type: ['null', 'string[]']
    label: Output transform to the template (LTA), one name per input volume
    inputBinding:
      prefix: --lta
  mapmov:
    type: ['null', 'string[]']
    label: Output input volumes resampled to the template, one name per input volume
    inputBinding:
      prefix: --mapmov
  ixforms:
    type: ['null', 'File[]']
    label: Initial transform files (LTA)
    inputBinding:
      prefix: --ixforms

  # Masking
  masks:
    type: ['null', 'File[]']
    label: Masks applied to the input volumes, one per input volume
    inputBinding:
      prefix: --masks

  # Weights
  weights:
    type: ['null', 'string[]']
    label: Output outlier weights, one name per input volume
    doc: The tool writes these only when it constructed weights.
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

outputs:
  out_file:
    type: File
    outputBinding:
      glob: $(inputs.template)
  out_lta:
    type: File[]
    outputBinding:
      glob: $(inputs.lta)
  out_mapmov:
    type: File[]
    outputBinding:
      glob: $(inputs.mapmov)
  out_weights:
    type: File[]
    outputBinding:
      glob: $(inputs.weights)
  log:
    type: File
    outputBinding:
      glob: mri_robust_template.log
