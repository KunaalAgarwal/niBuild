#!/usr/bin/env cwl-runner

# https://github.com/ANTsX/ANTs/wiki/Anatomy-of-an-antsRegistration-call

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'antsRegistration'

hints:
  DockerRequirement:
    dockerPull: fnndsc/ants:latest

requirements:
  InlineJavascriptRequirement: {}

stdout: antsRegistration.log
stderr: antsRegistration.log

inputs:
  dimensionality:
    type: int
    label: Image dimensionality (2 or 3)
    inputBinding: {prefix: -d}
  output_prefix:
    type: string
    label: Output transform prefix
    inputBinding:
      prefix: -o
      valueFrom: '[$(self),$(self)Warped.nii.gz,$(self)InverseWarped.nii.gz]'

  # Fixed and moving images
  fixed_image:
    type: File
    label: Fixed/reference image
  moving_image:
    type: File
    label: Moving image to register

  # First stage. Further stages go in additional_stages.
  metric:
    type: string
    label: Metric specification (e.g., MI[fixed,moving,1,32,Regular,0.25])
    inputBinding:
      prefix: -m
      valueFrom: $(self.replace("{fixed}", inputs.fixed_image.path).replace("{moving}", inputs.moving_image.path))
  transform:
    type: string
    label: Transform specification (e.g., Rigid[0.1])
    inputBinding: {prefix: -t}
  convergence:
    type: string
    label: Convergence specification (e.g., [1000x500x250x100,1e-6,10])
    inputBinding: {prefix: -c}
  shrink_factors:
    type: string
    label: Shrink factors per level (e.g., 8x4x2x1)
    inputBinding: {prefix: -f}
  smoothing_sigmas:
    type: string
    label: Smoothing sigmas per level (e.g., 3x2x1x0vox)
    inputBinding: {prefix: -s}

  # Later stages. antsRegistration reads the stages in the order their flags
  # appear, so this input is placed after the first-stage flags above.
  additional_stages:
    type: string[]?
    label: Later stages, one entry per stage
    doc: |
      The flags of one later stage per entry, written as on the command line, e.g.
      "--transform Affine[0.1] --metric MI[{fixed},{moving},1,32,Regular,0.25]
      --convergence [100x50,1e-6,10] --shrink-factors 2x1 --smoothing-sigmas 1x0vox".
      {fixed} and {moving} stand for the fixed and the moving image. Each entry is
      split at spaces into arguments; no shell reads it.
    inputBinding:
      position: 1
      valueFrom: |
        ${
          var args = [];
          for (var i = 0; i < self.length; i++) {
            var words = self[i].split(/\s+/);
            for (var j = 0; j < words.length; j++) {
              if (words[j] === "") continue;
              args.push(words[j]
                .split("{fixed}").join(inputs.fixed_image.path)
                .split("{moving}").join(inputs.moving_image.path));
            }
          }
          return args;
        }

  # Optional parameters
  initial_moving_transform:
    type: ['null', File]
    label: Initial transform for moving image
    inputBinding: {prefix: -r}
  initial_moving_transform_com:
    type:
      - 'null'
      - type: enum
        symbols: ['0', '1', '2']
    label: Initial translation alignment (0=geometric centre, 1=image intensities, 2=image origin)
    inputBinding:
      prefix: --initial-moving-transform
      valueFrom: '[$(inputs.fixed_image.path),$(inputs.moving_image.path),$(self)]'
  masks:
    type: ['null', string]
    label: Mask specification (fixedMask,movingMask or single mask)
    inputBinding: {prefix: -x}
  use_histogram_matching:
    type: ['null', boolean]
    label: Use histogram matching
    inputBinding:
      prefix: -u
      valueFrom: '$(self ? "1" : "0")'
  winsorize_image_intensities:
    type: ['null', string]
    label: Winsorize intensities (e.g., [0.005,0.995])
    inputBinding: {prefix: -w}
  use_float:
    type: ['null', boolean]
    label: Use float precision instead of double
    inputBinding: {prefix: --float}
  interpolation:
    type:
      - 'null'
      - type: enum
        symbols: [Linear, NearestNeighbor, Gaussian, BSpline, CosineWindowedSinc, WelchWindowedSinc, HammingWindowedSinc, LanczosWindowedSinc]
    label: Interpolation method
    inputBinding: {prefix: -n}
  verbose:
    type: ['null', boolean]
    label: Enable verbose output
    inputBinding:
      prefix: -v
      valueFrom: '$(self ? "1" : "0")'
  write_composite_transform:
    type: ['null', boolean]
    label: Write the transforms as one composite .h5 file (and its inverse)
    inputBinding:
      prefix: --write-composite-transform
      valueFrom: '$(self ? "1" : "0")'
  collapse_output_transforms:
    type: ['null', boolean]
    label: Combine adjacent transforms when writing them (on by default in ANTs)
    inputBinding:
      prefix: --collapse-output-transforms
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
  # Linear stages write <prefix>0GenericAffine.mat when collapsed (the default) and
  # one file per stage (0Rigid.mat, 1Affine.mat, ...) with collapse_output_transforms off.
  forward_transforms:
    type: File[]
    outputBinding:
      glob:
        - $(inputs.output_prefix)[0-9]*.mat
        - $(inputs.output_prefix)[0-9]Warp.nii.gz
  inverse_transforms:
    type: File[]
    outputBinding:
      glob: $(inputs.output_prefix)*InverseWarp.nii.gz
  # Written in place of the per-stage files when write_composite_transform is on
  composite_transform:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.output_prefix)Composite.h5
  inverse_composite_transform:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.output_prefix)InverseComposite.h5
  log:
    type: File
    outputBinding:
      glob: antsRegistration.log
