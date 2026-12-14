#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-surface-affine-regression
# Regress the affine transform between two surfaces

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-surface-affine-regression']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_surface_affine_regression.log
stderr: wb_surface_affine_regression.err.log

inputs:
  source_surface:
    type: File
    label: Source surface to compute transform from
    inputBinding:
      position: 1
  target_surface:
    type: File
    label: Target surface to compute transform to
    inputBinding:
      position: 2
  output_affine:
    type: string
    label: Output affine matrix filename
    inputBinding:
      position: 3

outputs:
  affine_transform:
    type: File
    outputBinding:
      glob: $(inputs.output_affine)
  log:
    type: File
    outputBinding:
      glob: wb_surface_affine_regression.log
  err_log:
    type: File
    outputBinding:
      glob: wb_surface_affine_regression.err.log
