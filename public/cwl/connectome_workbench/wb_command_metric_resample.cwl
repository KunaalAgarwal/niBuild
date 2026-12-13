#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-metric-resample
# Resample a metric file to a different mesh

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-metric-resample']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_metric_resample.log
stderr: wb_metric_resample.err.log

inputs:
  metric_in:
    type: File
    label: Input metric file to resample
    inputBinding:
      position: 1
  current_sphere:
    type: File
    label: Sphere with mesh matching metric_in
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
  metric_out:
    type: string
    label: Output resampled metric filename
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
  current_roi:
    type: ['null', File]
    label: ROI on current mesh indicating valid data vertices
    inputBinding:
      prefix: -current-roi
      position: 10
  valid_roi_out:
    type: ['null', string]
    label: Output ROI of valid vertices on new mesh
    inputBinding:
      prefix: -valid-roi-out
      position: 11
  largest:
    type: ['null', boolean]
    label: Use only the value of the vertex with the largest weight
    inputBinding:
      prefix: -largest
      position: 12
  column:
    type: ['null', string]
    label: Select a single column by number or name
    inputBinding:
      prefix: -column
      position: 13

outputs:
  output_metric:
    type: File
    outputBinding:
      glob: $(inputs.metric_out)
  valid_roi:
    type: ['null', File]
    outputBinding:
      glob: $(inputs.valid_roi_out)
  log:
    type: File
    outputBinding:
      glob: wb_metric_resample.log
  err_log:
    type: File
    outputBinding:
      glob: wb_metric_resample.err.log
