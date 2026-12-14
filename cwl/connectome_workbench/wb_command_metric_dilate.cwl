#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-metric-dilate
# Dilate a metric file

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-metric-dilate']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_metric_dilate.log
stderr: wb_metric_dilate.err.log

inputs:
  metric_in:
    type: File
    label: Input metric file
    inputBinding:
      position: 1
  surface:
    type: File
    label: Surface to compute neighbors on
    inputBinding:
      position: 2
  distance:
    type: float
    label: Maximum distance in mm to dilate
    inputBinding:
      position: 3
  metric_out:
    type: string
    label: Output dilated metric filename
    inputBinding:
      position: 4

  bad_vertex_roi:
    type: ['null', File]
    label: ROI of vertices to overwrite, rather than zero-value vertices
    inputBinding:
      prefix: -bad-vertex-roi
      position: 5
  data_roi:
    type: ['null', File]
    label: ROI of vertices that have data
    inputBinding:
      prefix: -data-roi
      position: 6
  column:
    type: ['null', string]
    label: Select a single column by number or name
    inputBinding:
      prefix: -column
      position: 7
  nearest:
    type: ['null', boolean]
    label: Use nearest good value instead of weighted average
    inputBinding:
      prefix: -nearest
      position: 8
  legacy_cutoff:
    type: ['null', boolean]
    label: Use old-style distance cutoff (default in older versions)
    inputBinding:
      prefix: -legacy-cutoff
      position: 9
  exponent:
    type: ['null', float]
    label: Exponent for weighting function (default 6)
    inputBinding:
      prefix: -exponent
      position: 10
  linear:
    type: ['null', boolean]
    label: Fill in values with linear interpolation along the strongest gradient
    doc: Cannot be combined with nearest.
    inputBinding:
      prefix: -linear
      position: 11
  corrected_areas:
    type: ['null', File]
    label: Vertex area metric to use instead of areas computed from the surface
    inputBinding:
      prefix: -corrected-areas
      position: 12

outputs:
  output_metric:
    type: File
    outputBinding:
      glob: $(inputs.metric_out)
  log:
    type: File
    outputBinding:
      glob: wb_metric_dilate.log
  err_log:
    type: File
    outputBinding:
      glob: wb_metric_dilate.err.log
