#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mri_coreg
# Multi-resolution boundary-based volume registration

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

  # Required inputs
  mov:
    type: File
    label: Moving (source) volume
    inputBinding:
      prefix: --mov
      position: 1
  ref:
    type: File
    label: Reference (target) volume
    inputBinding:
      prefix: --ref
      position: 2

  # Output options
  reg:
    type: ['null', string]
    label: Output registration file (reg.dat)
    inputBinding:
      prefix: --reg
  lta:
    type: ['null', string]
    label: Output LTA transform file
    inputBinding:
      prefix: --lta

  # Subject
  subject:
    type: ['null', string]
    label: FreeSurfer subject name
    inputBinding:
      prefix: --s

  # Registration parameters
  dof:
    type: ['null', int]
    label: Degrees of freedom (6, 9, or 12)
    inputBinding:
      prefix: --dof
  sep:
    type: ['null', double]
    label: Separation between samples in mm
    inputBinding:
      prefix: --sep
  ftol:
    type: ['null', double]
    label: Cost function tolerance
    inputBinding:
      prefix: --ftol
  linmintol:
    type: ['null', double]
    label: Line minimization tolerance
    inputBinding:
      prefix: --linmintol

  # Brute force
  brute:
    type: ['null', double]
    label: Brute force search range (delta in mm)
    inputBinding:
      prefix: --brute
  no_brute:
    type: ['null', boolean]
    label: Disable brute force search
    inputBinding:
      prefix: --no-brute

  # Masking
  ref_mask:
    type: ['null', File]
    label: Mask for reference volume
    inputBinding:
      prefix: --ref-mask
  no_ref_mask:
    type: ['null', boolean]
    label: Do not use a reference mask
    inputBinding:
      prefix: --no-ref-mask
  mov_mask:
    type: ['null', File]
    label: Mask for moving volume
    inputBinding:
      prefix: --mov-mask

  # Initialization
  init_reg:
    type: ['null', File]
    label: Initialize with existing registration file
    inputBinding:
      prefix: --init-reg

  # Performance
  threads:
    type: ['null', int]
    label: Number of threads
    inputBinding:
      prefix: --threads

outputs:
  out_reg_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.reg)
  out_lta:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.lta)
  log:
    type: File
    outputBinding:
      glob: mri_coreg.log
