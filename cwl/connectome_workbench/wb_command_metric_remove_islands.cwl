#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-metric-remove-islands
# Remove islands from an ROI metric

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-metric-remove-islands']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_metric_remove_islands.log
stderr: wb_metric_remove_islands.err.log

inputs:
  surface:
    type: File
    label: Surface to use for neighbor information
    inputBinding:
      position: 1
  metric_in:
    type: File
    label: Input ROI metric
    inputBinding:
      position: 2
  metric_out:
    type: string
    label: Output metric filename
    inputBinding:
      position: 3

  corrected_areas:
    type: ['null', File]
    label: Vertex area metric to correct for distortion
    inputBinding:
      prefix: -corrected-areas
      position: 4

outputs:
  output_metric:
    type: File
    outputBinding:
      glob: $(inputs.metric_out)
  log:
    type: File
    outputBinding:
      glob: wb_metric_remove_islands.log
  err_log:
    type: File
    outputBinding:
      glob: wb_metric_remove_islands.err.log
