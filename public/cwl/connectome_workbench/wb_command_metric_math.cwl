#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-metric-math
# Evaluate expression on metric files

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-metric-math']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

requirements:
  InlineJavascriptRequirement: {}

stdout: wb_metric_math.log
stderr: wb_metric_math.err.log

inputs:
  expression:
    type: string
    label: Math expression to evaluate (e.g., 'abs(x)')
    inputBinding:
      position: 1
  output_metric:
    type: string
    label: Output metric filename
    inputBinding:
      position: 2

  var_name:
    type: ['null', string]
    label: Variable name used in expression
    inputBinding:
      prefix: -var
      position: 3
  var_metric:
    type: ['null', File]
    label: Metric file for variable
    inputBinding:
      position: 4
  # -column and -repeat are options of the -var they follow
  var_column:
    type: ['null', string]
    label: Use a single column of the variable's metric (number or name)
    inputBinding:
      prefix: -column
      position: 5
  var_repeat:
    type: ['null', boolean]
    label: Reuse the variable's single column for every column of the calculation
    inputBinding:
      prefix: -repeat
      position: 6

  var2_name:
    type: ['null', string]
    label: Second variable name
    inputBinding:
      prefix: -var
      position: 7
  var2_metric:
    type: ['null', File]
    label: Metric file for second variable
    inputBinding:
      position: 8
  var2_column:
    type: ['null', string]
    label: Use a single column of the second variable's metric (number or name)
    inputBinding:
      prefix: -column
      position: 9
  var2_repeat:
    type: ['null', boolean]
    label: Reuse the second variable's single column for every column of the calculation
    inputBinding:
      prefix: -repeat
      position: 10

  fixnan:
    type: ['null', float]
    label: Replace NaN results with this value
    inputBinding:
      prefix: -fixnan
      position: 11

outputs:
  output:
    type: File
    outputBinding:
      glob: $(inputs.output_metric)
  log:
    type: File
    outputBinding:
      glob: wb_metric_math.log
  err_log:
    type: File
    outputBinding:
      glob: wb_metric_math.err.log
