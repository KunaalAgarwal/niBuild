#!/usr/bin/env cwl-runner

# https://github.com/ANTsX/ANTs/blob/master/Scripts/antsRegistrationSyNQuick.sh

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'antsRegistrationSyNQuick.sh'

hints:
  DockerRequirement:
    dockerPull: fnndsc/ants:latest

requirements:
  InlineJavascriptRequirement: {}

stdout: antsRegistrationSyNQuick.log
stderr: antsRegistrationSyNQuick.log

inputs:
  dimensionality:
    type: int
    label: Image dimensionality (2 or 3)
    inputBinding: {prefix: -d}
  fixed_image:
    type: File
    label: Fixed/reference image
    inputBinding: {prefix: -f}
  moving_image:
    type: File
    label: Moving/target image to register
    inputBinding: {prefix: -m}
  output_prefix:
    type: string
    label: Output prefix for transform files
    inputBinding: {prefix: -o}

  # Optional parameters
  transform_type:
    type:
      - 'null'
      - type: enum
        symbols: [t, r, a, s, sr, so, b, br, bo]
    label: Transform type (t=translation, r=rigid, a=affine, s=SyN, b=b-spline SyN)
    inputBinding: {prefix: -t}
  num_threads:
    type: ['null', int]
    label: Number of threads
    inputBinding: {prefix: -n}
  precision:
    type:
      - 'null'
      - type: enum
        symbols: [f, d]
    label: Precision (f=float, d=double)
    inputBinding: {prefix: -p}
  masks:
    type: ['null', string]
    label: Mask images (fixedMask,movingMask)
    inputBinding: {prefix: -x}
  initial_transform:
    type: ['null', File]
    label: Initial transform
    inputBinding: {prefix: -i}
  histogram_matching:
    type: ['null', boolean]
    label: Use histogram matching
    inputBinding:
      prefix: -j
      valueFrom: '$(self ? "1" : "0")'
  reproducible:
    type: ['null', boolean]
    label: Enable reproducible mode with fixed random seed
    inputBinding:
      prefix: -y
      valueFrom: '$(self ? "1" : "0")'
  collapse_transforms:
    type: ['null', boolean]
    label: Collapse output transforms
    doc: |
      On by default in the tool. Set to false to keep the transforms separate (-z 0):
      affine_transform is then empty and linear_transforms lists one file per stage.
    inputBinding:
      prefix: -z
      valueFrom: '$(self ? "1" : "0")'

outputs:
  warped_image:
    type: File
    outputBinding:
      glob: $(inputs.output_prefix)Warped.nii.gz
  inverse_warped_image:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.output_prefix)InverseWarped.nii.gz
  # With collapsed transforms (the default) the linear part is one file,
  # <prefix>0GenericAffine.mat. With collapse_transforms off each stage writes
  # its own file (0DerivedInitialMovingTranslation.mat, 1Rigid.mat, 2Affine.mat)
  # and the warp is numbered after them.
  affine_transform:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.output_prefix)0GenericAffine.mat
  linear_transforms:
    type: File[]
    outputBinding:
      glob: $(inputs.output_prefix)[0-9]*.mat
  warp_field:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.output_prefix)[0-9]Warp.nii.gz
  inverse_warp_field:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.output_prefix)[0-9]InverseWarp.nii.gz
  log:
    type: File
    outputBinding:
      glob: antsRegistrationSyNQuick.log
