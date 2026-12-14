#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-surface-apply-affine
# Apply an affine transform to a surface file

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-surface-apply-affine']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_surface_apply_affine.log
stderr: wb_surface_apply_affine.err.log

inputs:
  surface_in:
    type: File
    label: Input surface file
    inputBinding:
      position: 1
  affine_file:
    type: File
    label: Affine transform file
    inputBinding:
      position: 2
  surface_out:
    type: string
    label: Output surface filename
    inputBinding:
      position: 3

  flirt_source_volume:
    type: ['null', File]
    label: Source volume for FLIRT affine (use with -flirt)
    inputBinding:
      prefix: -flirt
      position: 4
  flirt_target_volume:
    type: ['null', File]
    label: Target volume for FLIRT affine
    inputBinding:
      position: 5

outputs:
  out_surface:
    type: File
    outputBinding:
      glob: $(inputs.surface_out)
  log:
    type: File
    outputBinding:
      glob: wb_surface_apply_affine.log
  err_log:
    type: File
    outputBinding:
      glob: wb_surface_apply_affine.err.log
