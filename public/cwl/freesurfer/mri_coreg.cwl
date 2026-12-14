#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mri_coreg
# Linear registration of two volumes, in the manner of SPM's coregistration

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mri_coreg'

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

stdout: mri_coreg.log
stderr: mri_coreg.log

inputs:
  subjects_dir:
    type: Directory
    label: FreeSurfer SUBJECTS_DIR
  fs_license:
    type: File
    label: FreeSurfer license file

  # Volumes
  mov:
    type: File
    label: Moving (source) volume
    inputBinding:
      prefix: --mov
      position: 1
  ref:
    type: ['null', File]
    label: Reference (target) volume
    doc: Leave empty when a subject is given; the subject's brainmask.mgz is then the reference.
    inputBinding:
      prefix: --ref
      position: 2

  # Outputs
  reg:
    type: string
    default: registration.lta
    label: Output registration file (LTA)
    inputBinding:
      prefix: --reg
      position: 3
  regdat:
    type: ['null', string]
    label: Also write the registration in reg.dat format
    inputBinding:
      prefix: --regdat
      position: 4

  # Subject (must come before no_ref_mask on the command line)
  subject:
    type: ['null', string]
    label: FreeSurfer subject name
    doc: Uses the subject's brainmask.mgz as reference when ref is empty, and masks it with aparc+aseg.mgz.
    inputBinding:
      prefix: --s
      position: 5

  # Registration parameters
  dof:
    type: ['null', int]
    label: Degrees of freedom (6, 9, or 12)
    inputBinding:
      prefix: --dof
      position: 10
  sep:
    type: ['null', double]
    label: Spatial scale in voxels (the tool's default is 2 and 4)
    inputBinding:
      prefix: --sep
      position: 10
  ftol:
    type: ['null', double]
    label: Cost function tolerance
    inputBinding:
      prefix: --ftol
      position: 10
  linmintol:
    type: ['null', double]
    label: Line minimization tolerance
    inputBinding:
      prefix: --linmintol
      position: 10

  # Brute-force search
  no_bf:
    type: ['null', boolean]
    label: Do not do the brute-force search
    inputBinding:
      prefix: --no-bf
      position: 10
  bf_lim:
    type: ['null', double]
    label: Limit of the brute-force search (plus/minus)
    inputBinding:
      prefix: --bf-lim
      position: 10
  bf_nsamp:
    type: ['null', int]
    label: Number of samples in the brute-force search
    inputBinding:
      prefix: --bf-nsamp
      position: 10

  # Masking
  ref_mask:
    type: ['null', File]
    label: Mask for reference volume
    inputBinding:
      prefix: --ref-mask
      position: 10
  no_ref_mask:
    type: ['null', boolean]
    label: Do not use a reference mask
    inputBinding:
      prefix: --no-ref-mask
      position: 10
  mov_mask:
    type: ['null', File]
    label: Mask for moving volume
    inputBinding:
      prefix: --mov-mask
      position: 10

  # Initialization
  init_reg:
    type: ['null', File]
    label: Initialize with existing registration file
    inputBinding:
      prefix: --init-reg
      position: 10

  # Performance
  threads:
    type: ['null', int]
    label: Number of threads
    inputBinding:
      prefix: --threads
      position: 10

outputs:
  out_reg_file:
    type: File
    outputBinding:
      glob: $(inputs.reg)
  out_regdat:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.regdat)
  log:
    type: File
    outputBinding:
      glob: mri_coreg.log
