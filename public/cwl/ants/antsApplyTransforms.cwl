#!/usr/bin/env cwl-runner

# https://manpages.ubuntu.com/manpages/focal/man1/antsApplyTransforms.1.html

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'antsApplyTransforms'

hints:
  DockerRequirement:
    dockerPull: fnndsc/ants:latest

requirements:
  InlineJavascriptRequirement: {}

stdout: antsApplyTransforms.log
stderr: antsApplyTransforms.log

inputs:
  dimensionality:
    type: int
    label: Image dimensionality (2, 3, or 4)
    inputBinding: {prefix: -d}
  input_image:
    type: File
    label: Input image to transform
    inputBinding: {prefix: -i}
  reference_image:
    type: File
    label: Reference image defining output space
    inputBinding: {prefix: -r}
  output_image:
    type: string
    label: Output transformed image filename
    inputBinding: {prefix: -o}

  # Transform specification. Both inputs are written to the command line by
  # the expression under "arguments".
  transforms:
    type: File[]?
    label: Transform files (applied in reverse order - last specified first)
    doc: Leave empty to apply the identity transform, which only resamples the input onto the reference image.
  invert_transforms:
    type: boolean[]?
    label: Invert each transform (one true/false per transform, in the same order)
    doc: |
      Leave empty to invert none. Otherwise give one value per entry of "transforms".
      ANTs can invert a transform this way only where its class defines an inverse, as an
      affine .mat does; for a warp field, pass its inverse warp file instead.

  # Optional parameters
  interpolation:
    type:
      - 'null'
      - type: enum
        symbols: [Linear, NearestNeighbor, Gaussian, BSpline, CosineWindowedSinc, WelchWindowedSinc, HammingWindowedSinc, LanczosWindowedSinc, GenericLabel, MultiLabel]
    label: Interpolation method
    inputBinding: {prefix: -n}
  default_value:
    type: ['null', double]
    label: Default voxel value for out-of-bounds points
    inputBinding: {prefix: -f}
  input_image_type:
    type:
      - 'null'
      - type: enum
        symbols: ['0', '1', '2', '3']
    label: Input image type (0=scalar, 1=vector, 2=tensor, 3=time-series)
    inputBinding: {prefix: -e}
  output_data_type:
    type:
      - 'null'
      - type: enum
        symbols: [char, uchar, short, int, float, double, default]
    label: Output data type (a direct cast; values are not rescaled)
    inputBinding: {prefix: --output-data-type}
  use_float:
    type: ['null', boolean]
    label: Use float instead of double for computations
    inputBinding: {prefix: --float}
  verbose:
    type: ['null', boolean]
    label: Enable verbose output
    inputBinding:
      prefix: -v
      valueFrom: '$(self ? "1" : "0")'

arguments:
  # One --transform per file: "file", or "[file,1]" where it is to be inverted.
  # With no file, the identity transform.
  - valueFrom: |
      ${
        var files = inputs.transforms || [];
        var invert = inputs.invert_transforms || [];
        if (invert.length > 0 && invert.length !== files.length) {
          throw new Error("invert_transforms has " + invert.length + " entries for " + files.length + " transforms; give one per transform or none.");
        }
        if (files.length === 0) return ["--transform", "identity"];
        var args = [];
        for (var i = 0; i < files.length; i++) {
          args.push("--transform");
          args.push(invert[i] ? "[" + files[i].path + ",1]" : files[i].path);
        }
        return args;
      }

outputs:
  transformed_image:
    type: File
    outputBinding:
      glob: $(inputs.output_image)
  log:
    type: File
    outputBinding:
      glob: antsApplyTransforms.log
