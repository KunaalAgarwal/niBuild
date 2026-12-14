#!/usr/bin/env cwl-runner

# https://github.com/ANTsX/ANTs
# Affine initializer for antsRegistration

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'antsAI'

hints:
  DockerRequirement:
    dockerPull: fnndsc/ants:latest

requirements:
  InlineJavascriptRequirement: {}

stdout: antsAI.log
stderr: antsAI.log

inputs:
  dimensionality:
    type: int
    label: Image dimensionality (2 or 3)
    inputBinding: {prefix: -d}
  output_transform:
    type: string
    label: Output transform filename
    inputBinding: {prefix: -o}

  # Images (referenced inside the metric string)
  fixed_image:
    type: File
    label: Fixed/reference image
  moving_image:
    type: File
    label: Moving image to align

  # Metric specification
  metric:
    type: string
    label: "Metric specification (e.g., Mattes[{fixed},{moving},32,Regular,0.25])"
    inputBinding:
      prefix: -m
      valueFrom: $(self.replace("{fixed}", inputs.fixed_image.path).replace("{moving}", inputs.moving_image.path))

  # Transform type
  transform:
    type: string
    label: "Transform type (e.g., Affine[0.1], Rigid[0.1], Similarity[0.1])"
    inputBinding: {prefix: -t}

  # Search parameters
  search_factor:
    type: ['null', string]
    label: "Search factor in degrees (e.g., 20 or [20,1.0])"
    inputBinding: {prefix: -s}
  convergence:
    type: ['null', string]
    label: "Convergence (e.g., 10 or [10,1e-6,10])"
    inputBinding: {prefix: -c}
  principal_axes:
    type: ['null', string]
    label: "Use principal axes alignment (0 or 1)"
    inputBinding: {prefix: -p}
  local_search:
    type: ['null', string]
    label: "Translation search grid in mm (e.g., [25,0x0x0])"
    inputBinding: {prefix: -g}

  # Masks limit the voxels the metric uses: -x fixedMask or -x [fixedMask,movingMask]
  fixed_mask:
    type: ['null', File]
    label: Mask for the fixed image
  moving_mask:
    type: ['null', File]
    label: Mask for the moving image (needs a fixed mask too)

  # Optional
  random_seed:
    type: ['null', int]
    label: Fixed seed for random number generation (0 uses the system time)
    inputBinding: {prefix: --random-seed}
  verbose:
    type: ['null', boolean]
    label: Enable verbose output
    inputBinding:
      prefix: -v
      valueFrom: '$(self ? "1" : "0")'

arguments:
  - prefix: -x
    valueFrom: |
      ${
        if (!inputs.fixed_mask) return null;
        if (!inputs.moving_mask) return inputs.fixed_mask.path;
        return "[" + inputs.fixed_mask.path + "," + inputs.moving_mask.path + "]";
      }

outputs:
  output_transform_file:
    type: File
    outputBinding:
      glob: $(inputs.output_transform)
  log:
    type: File
    outputBinding:
      glob: antsAI.log
