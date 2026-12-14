#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-surface-modify-sphere
# Change radius and optionally recenter a sphere

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-surface-modify-sphere']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_surface_modify_sphere.log
stderr: wb_surface_modify_sphere.err.log

inputs:
  sphere_in:
    type: File
    label: Input sphere surface
    inputBinding:
      position: 1
  radius:
    type: float
    label: Desired radius of output sphere
    inputBinding:
      position: 2
  sphere_out:
    type: string
    label: Output sphere filename
    inputBinding:
      position: 3

  recenter:
    type: ['null', boolean]
    label: Recenter the sphere to the origin
    inputBinding:
      prefix: -recenter
      position: 4

outputs:
  modified_surface:
    type: File
    outputBinding:
      glob: $(inputs.sphere_out)
  log:
    type: File
    outputBinding:
      glob: wb_surface_modify_sphere.log
  err_log:
    type: File
    outputBinding:
      glob: wb_surface_modify_sphere.err.log
