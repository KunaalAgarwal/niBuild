#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-create-signed-distance-volume
# Create a signed distance volume from a surface

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-create-signed-distance-volume']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_create_signed_distance_volume.log
stderr: wb_create_signed_distance_volume.err.log

inputs:
  surface:
    type: File
    label: Input surface GIFTI file
    inputBinding:
      position: 1
  reference_volume:
    type: File
    label: Volume to use for spacing and dimensions
    inputBinding:
      position: 2
  output_volume:
    type: string
    label: Output signed distance volume filename
    inputBinding:
      position: 3

  roi_out:
    type: ['null', string]
    label: Output ROI volume indicating voxels within range
    inputBinding:
      prefix: -roi-out
      position: 4
  fill_value:
    type: ['null', float]
    label: Value to use for voxels too far from surface (default 0)
    inputBinding:
      prefix: -fill-value
      position: 5
  exact_limit:
    type: ['null', float]
    label: Distance for exact algorithm (default 5mm)
    inputBinding:
      prefix: -exact-limit
      position: 6
  approx_limit:
    type: ['null', float]
    label: Distance for approximate algorithm (default 20mm)
    inputBinding:
      prefix: -approx-limit
      position: 7
  approx_neighborhood:
    type: ['null', int]
    label: Voxel neighborhood for approximate algorithm (default 2)
    inputBinding:
      prefix: -approx-neighborhood
      position: 8
  winding:
    type:
      - 'null'
      - type: enum
        symbols: [EVEN_ODD, NEGATIVE, NONZERO, NORMALS]
    label: Winding method for the inside-surface test (default EVEN_ODD)
    inputBinding:
      prefix: -winding
      position: 9

outputs:
  output_file:
    type: File
    outputBinding:
      glob: $(inputs.output_volume)
  roi_file:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.roi_out)
  log:
    type: File
    outputBinding:
      glob: wb_create_signed_distance_volume.log
  err_log:
    type: File
    outputBinding:
      glob: wb_create_signed_distance_volume.err.log
