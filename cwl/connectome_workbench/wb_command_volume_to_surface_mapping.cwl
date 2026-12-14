#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-volume-to-surface-mapping
# Map volume data to a surface

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-volume-to-surface-mapping']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_volume_to_surface_mapping.log
stderr: wb_volume_to_surface_mapping.err.log

inputs:
  volume_file:
    type: File
    label: Volume file to map data from
    inputBinding:
      position: 1
  surface:
    type: File
    label: Surface file to map data onto
    inputBinding:
      position: 2
  metric_out:
    type: string
    label: Output metric filename
    inputBinding:
      position: 3

  # Mapping methods (mutually exclusive)
  trilinear:
    type: ['null', boolean]
    label: Use trilinear volume interpolation
    inputBinding:
      prefix: -trilinear
      position: 4
  enclosing:
    type: ['null', boolean]
    label: Use enclosing voxel value
    inputBinding:
      prefix: -enclosing
      position: 4
  cubic:
    type: ['null', boolean]
    label: Use cubic splines
    inputBinding:
      prefix: -cubic
      position: 4

  # Ribbon-constrained mapping
  ribbon_inner_surf:
    type: ['null', File]
    label: Inner surface for ribbon-constrained mapping (white)
    inputBinding:
      prefix: -ribbon-constrained
      position: 4
  ribbon_outer_surf:
    type: ['null', File]
    label: Outer surface for ribbon-constrained mapping (pial)
    inputBinding:
      position: 5
  ribbon_volume_roi:
    type: ['null', File]
    label: Volume ROI that limits the voxels used (ribbon-constrained mapping)
    inputBinding:
      prefix: -volume-roi
      position: 6
  ribbon_voxel_subdiv:
    type: ['null', int]
    label: Voxel subdivision for ribbon method (default 3)
    inputBinding:
      prefix: -voxel-subdiv
      position: 7

  subvol:
    type: ['null', string]
    label: Select a single subvolume by number or name
    inputBinding:
      prefix: -subvol-select
      position: 8

outputs:
  metric_file:
    type: File
    outputBinding:
      glob: $(inputs.metric_out)
  log:
    type: File
    outputBinding:
      glob: wb_volume_to_surface_mapping.log
  err_log:
    type: File
    outputBinding:
      glob: wb_volume_to_surface_mapping.err.log
