#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-metric-mask
# Mask a metric file with an ROI

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-metric-mask']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_metric_mask.log
stderr: wb_metric_mask.err.log

inputs:
  metric_in:
    type: File
    label: Input metric file
    inputBinding:
      position: 1
  mask:
    type: File
    label: Mask metric (zero values mask out data)
    inputBinding:
      position: 2
  metric_out:
    type: string
    label: Output masked metric filename
    inputBinding:
      position: 3

  column:
    type: ['null', string]
    label: Select a single column by number or name
    inputBinding:
      prefix: -column
      position: 4

outputs:
  output_metric:
    type: File
    outputBinding:
      glob: $(inputs.metric_out)
  log:
    type: File
    outputBinding:
      glob: wb_metric_mask.log
  err_log:
    type: File
    outputBinding:
      glob: wb_metric_mask.err.log
