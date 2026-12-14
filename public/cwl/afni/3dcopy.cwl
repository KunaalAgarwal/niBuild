#!/usr/bin/env cwl-runner

# https://afni.nimh.nih.gov/pub/dist/doc/program_help/3dcopy.html

cwlVersion: v1.2
class: CommandLineTool
baseCommand: '3dcopy'

hints:
  DockerRequirement:
    dockerPull: brainlife/afni:latest

stdout: $(inputs.new_prefix).log
stderr: $(inputs.new_prefix).log

inputs:
  old_dataset:
    type: File
    label: Source dataset to copy
    inputBinding: {position: 1}
  new_prefix:
    type: string
    label: New dataset prefix
    inputBinding: {position: 2}

  # Options
  verb:
    type: ['null', boolean]
    label: Print progress reports
    inputBinding: {prefix: -verb}
  denote:
    type: ['null', boolean]
    label: Remove Notes from the file
    inputBinding: {prefix: -denote}

# Outputs follow AFNI's naming. A plain prefix gives <prefix>+orig.HEAD (or
# +tlrc.HEAD) with its data in <prefix>+orig.BRIK, collected as a secondary
# file. A prefix ending in .nii or .nii.gz gives that one NIfTI file.
outputs:
  copied:
    type: File
    outputBinding:
      glob:
        - $(inputs.new_prefix)+orig.HEAD
        - $(inputs.new_prefix)+tlrc.HEAD
        - $(inputs.new_prefix)
    secondaryFiles:
      - ^.BRIK
      - ^.BRIK.gz
  log:
    type: File
    outputBinding:
      glob: $(inputs.new_prefix).log
