#!/usr/bin/env cwl-runner

# https://www.humanconnectome.org/software/workbench-command/-cifti-create-dense-scalar
# Create a dense scalar CIFTI file

cwlVersion: v1.2
class: CommandLineTool
baseCommand: ['wb_command', '-cifti-create-dense-scalar']

hints:
  DockerRequirement:
    dockerPull: khanlab/connectome-workbench:latest

stdout: wb_cifti_create_dense_scalar.log
stderr: wb_cifti_create_dense_scalar.err.log

inputs:
  cifti_out:
    type: string
    label: Output CIFTI dscalar filename
    inputBinding:
      position: 1

  volume_data:
    type: ['null', File]
    label: Volume data file
    inputBinding:
      prefix: -volume
      position: 2
  volume_structure_label:
    type: ['null', File]
    label: Label volume defining volume structures
    inputBinding:
      position: 3

  left_metric:
    type: ['null', File]
    label: Left hemisphere metric file
    inputBinding:
      prefix: -left-metric
      position: 4
  roi_left:
    type: ['null', File]
    label: ROI for left hemisphere
    inputBinding:
      prefix: -roi-left
      position: 5

  right_metric:
    type: ['null', File]
    label: Right hemisphere metric file
    inputBinding:
      prefix: -right-metric
      position: 6
  roi_right:
    type: ['null', File]
    label: ROI for right hemisphere
    inputBinding:
      prefix: -roi-right
      position: 7

  cerebellum_metric:
    type: ['null', File]
    label: Cerebellum metric file
    inputBinding:
      prefix: -cerebellum-metric
      position: 8
  roi_cerebellum:
    type: ['null', File]
    label: ROI for cerebellum
    inputBinding:
      prefix: -roi-cerebellum
      position: 9

  name_file:
    type: ['null', File]
    label: Text file with map names (one per line)
    inputBinding:
      prefix: -name-file
      position: 10

outputs:
  output_cifti:
    type: File
    outputBinding:
      glob: $(inputs.cifti_out)
  log:
    type: File
    outputBinding:
      glob: wb_cifti_create_dense_scalar.log
  err_log:
    type: File
    outputBinding:
      glob: wb_cifti_create_dense_scalar.err.log
