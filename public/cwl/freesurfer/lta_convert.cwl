#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/lta_convert
# Convert between linear transform file formats (LTA, FSL, MNI xfm, reg.dat)

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'lta_convert'

hints:
  DockerRequirement:
    dockerPull: freesurfer/freesurfer:7.4.1

requirements:
  InlineJavascriptRequirement: {}
  EnvVarRequirement:
    envDef:
      - envName: SUBJECTS_DIR
        envValue: $(inputs.subjects_dir.path)
      - envName: FS_LICENSE
        envValue: $(inputs.fs_license.path)
      # lta_convert refuses to write an FSL matrix (out_fsl) without this
      - envName: FSLOUTPUTTYPE
        envValue: NIFTI_GZ

stdout: lta_convert.log
stderr: lta_convert.log

inputs:
  subjects_dir:
    type: Directory
    label: FreeSurfer SUBJECTS_DIR
  fs_license:
    type: File
    label: FreeSurfer license file

  # Input formats (choose one)
  in_lta:
    type: ['null', File]
    label: Input LTA transform file
    inputBinding:
      prefix: --inlta
  identity:
    type: ['null', boolean]
    label: Start from the identity transform instead of an input file
    doc: |
      Passes --inlta identity.nofile. Give src and trg: the result is the identity
      transform between those two image geometries.
    inputBinding:
      prefix: --inlta
      valueFrom: '$(self ? "identity.nofile" : null)'
  in_fsl:
    type: ['null', File]
    label: Input FSL-style matrix file
    inputBinding:
      prefix: --infsl
  in_mni:
    type: ['null', File]
    label: Input MNI/XFM transform file
    inputBinding:
      prefix: --inmni
  in_reg:
    type: ['null', File]
    label: Input tkregister-style registration file
    inputBinding:
      prefix: --inreg
  in_niftyreg:
    type: ['null', File]
    label: Input NiftyReg transform file
    inputBinding:
      prefix: --inniftyreg
  in_itk:
    type: ['null', File]
    label: Input ITK/ANTs transform file
    inputBinding:
      prefix: --initk

  # Output formats (choose one or more)
  out_lta:
    type: ['null', string]
    label: Output LTA transform file
    inputBinding:
      prefix: --outlta
  out_fsl:
    type: ['null', string]
    label: Output FSL-style matrix file
    inputBinding:
      prefix: --outfsl
  out_mni:
    type: ['null', string]
    label: Output MNI/XFM transform file
    inputBinding:
      prefix: --outmni
  out_reg:
    type: ['null', string]
    label: Output tkregister-style registration file
    inputBinding:
      prefix: --outreg
  out_itk:
    type: ['null', string]
    label: Output ITK/ANTs transform file
    inputBinding:
      prefix: --outitk

  # Geometry references (required for some conversions)
  src:
    type: ['null', File]
    label: Source geometry volume
    inputBinding:
      prefix: --src
  trg:
    type: ['null', File]
    label: Target geometry volume
    inputBinding:
      prefix: --trg
  subject:
    type: ['null', string]
    label: Subject name (for reg.dat)
    inputBinding:
      prefix: --subject

  # Modification
  invert:
    type: ['null', boolean]
    label: Invert the transform
    inputBinding:
      prefix: --invert
  ltavox2vox:
    type: ['null', boolean]
    label: Output LTA as vox2vox (default is ras2ras)
    inputBinding:
      prefix: --ltavox2vox

outputs:
  out_lta_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.out_lta)
  out_fsl_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.out_fsl)
  out_mni_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.out_mni)
  out_reg_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.out_reg)
  out_itk_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.out_itk)
  log:
    type: File
    outputBinding:
      glob: lta_convert.log
