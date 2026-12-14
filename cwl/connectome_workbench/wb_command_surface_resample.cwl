#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-surface-resample
# Resample a surface to a different mesh

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-surface-resample']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_surface_resample.log
stderr: wb_surface_resample.err.log

inputs:
  surface_in:
    type: File
    label: Input surface to resample
    inputBinding:
      position: 1
  current_sphere:
    type: File
    label: Sphere with mesh matching surface_in
    inputBinding:
      position: 2
  new_sphere:
    type: File
    label: Sphere with desired output mesh
    inputBinding:
      position: 3
  method:
    type:
      type: enum
      symbols: [BARYCENTRIC, ADAP_BARY_AREA]
    label: Resampling method
    inputBinding:
      position: 4
  surface_out:
    type: string
    label: Output resampled surface filename
    inputBinding:
      position: 5

  area_surfs_current:
    type: ['null', File]
    label: Current area surface for ADAP_BARY_AREA correction
    inputBinding:
      prefix: -area-surfs
      position: 6
  area_surfs_new:
    type: ['null', File]
    label: New area surface for ADAP_BARY_AREA correction
    inputBinding:
      position: 7
  area_metrics_current:
    type: ['null', File]
    label: Current area metric for ADAP_BARY_AREA correction
    inputBinding:
      prefix: -area-metrics
      position: 8
  area_metrics_new:
    type: ['null', File]
    label: New area metric for ADAP_BARY_AREA correction
    inputBinding:
      position: 9

outputs:
  resampled:
    type: File
    outputBinding:
      glob: $(inputs.surface_out)
  log:
    type: File
    outputBinding:
      glob: wb_surface_resample.log
  err_log:
    type: File
    outputBinding:
      glob: wb_surface_resample.err.log
