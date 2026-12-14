#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mri_vol2vol
# Resample a volume into another space

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mri_vol2vol'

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

stdout: mri_vol2vol.log
stderr: mri_vol2vol.log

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
  targ:
    type: ['null', File]
    label: Target volume (defines output geometry)
    inputBinding:
      prefix: --targ
      position: 2
  o:
    type: string
    label: Output resampled volume
    inputBinding:
      prefix: --o
      position: 3

  # Transform options (choose one)
  lta:
    type: ['null', File]
    label: Apply LTA transform
    inputBinding:
      prefix: --lta
  reg:
    type: ['null', File]
    label: Apply tkregister-style registration file
    inputBinding:
      prefix: --reg
  fsl_reg:
    type: ['null', File]
    label: Apply FSL-style registration matrix
    inputBinding:
      prefix: --fsl
  no_resample:
    type: ['null', boolean]
    label: Do not resample (change vox2ras only)
    inputBinding:
      prefix: --no-resample

  # Interpolation
  interp:
    type:
      - 'null'
      - type: enum
        symbols: [trilinear, nearest, cubic]
    label: Interpolation method
    inputBinding:
      prefix: --interp

  # Additional options
  inv:
    type: ['null', boolean]
    label: Invert the transform before applying
    inputBinding:
      prefix: --inv
  keep_precision:
    type: ['null', boolean]
    label: Keep input precision in output
    inputBinding:
      prefix: --keep-precision
  reg_final:
    type: ['null', string]
    label: Output final registration file (reg.dat format)
    inputBinding:
      prefix: --reg-final

  # Talairach
  tal:
    type: ['null', boolean]
    label: Resample to talairach space
    inputBinding:
      prefix: --tal
  talres:
    type: ['null', int]
    label: Talairach resolution in mm
    inputBinding:
      prefix: --talres

  # Subject
  subject:
    type: ['null', string]
    label: FreeSurfer subject name (for --tal or --regheader)
    inputBinding:
      prefix: --s
  regheader:
    type: ['null', boolean]
    label: Register via header info only
    inputBinding:
      prefix: --regheader

outputs:
  transformed_file:
    type: File
    outputBinding:
      glob: $(inputs.o)
  out_reg_final:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.reg_final)
  log:
    type: File
    outputBinding:
      glob: mri_vol2vol.log
