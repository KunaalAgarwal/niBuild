#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mris_expand
# Expand (or shrink) a surface outward along its normals

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mris_expand'

hints:
  DockerRequirement:
    dockerPull: freesurfer/freesurfer:7.4.1

requirements:
  EnvVarRequirement:
    envDef:
      - envName: SUBJECTS_DIR
        envValue: $(inputs.subjects_dir.path)
      - envName: FS_LICENSE
        envValue: $(inputs.fs_license.path)

stdout: mris_expand.log
stderr: mris_expand.log

inputs:
  subjects_dir:
    type: Directory
    label: FreeSurfer SUBJECTS_DIR
  fs_license:
    type: File
    label: FreeSurfer license file

  # Required inputs
  in_file:
    type: File
    label: Input surface file
    inputBinding:
      position: 1
  distance:
    type: double
    label: Distance to expand (mm, negative to shrink)
    inputBinding:
      position: 2
  out_file:
    type: string
    label: Output surface file
    inputBinding:
      position: 3

  # Options
  thickness:
    type: ['null', boolean]
    label: Use cortical thickness as expansion distance
    inputBinding:
      prefix: -thickness
      position: 0
  navgs:
    type: ['null', int]
    label: Number of smoothing averages
    inputBinding:
      prefix: -N
      position: 0
  sphere:
    type: ['null', boolean]
    label: Expand as if on a sphere
    inputBinding:
      prefix: -sphere
      position: 0

outputs:
  expanded_surface:
    type: File
    outputBinding:
      glob: $(inputs.out_file)
  log:
    type: File
    outputBinding:
      glob: mris_expand.log
