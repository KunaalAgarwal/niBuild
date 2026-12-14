#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mris_convert
# Convert between surface file formats (FreeSurfer, GIFTI, STL, VTK, etc.)

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mris_convert'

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

stdout: mris_convert.log
stderr: mris_convert.log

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
      position: 100
  second_in_file:
    type: ['null', File]
    label: Second input surface (needed with combinesurfs)
    inputBinding:
      position: 101
  # Without a folder, some modes (-c, --annot) write next to the input surface,
  # which is read-only here, so the name is given inside the output folder.
  out_file:
    type: string
    label: Output filename
    inputBinding:
      position: 102
      valueFrom: $(runtime.outdir)/$(self)

  # Coordinate transform options
  to_scanner:
    type: ['null', boolean]
    label: Convert coordinates from FreeSurfer (tkr) space to scanner space
    inputBinding:
      prefix: --to-scanner
      position: 1
  to_tkr:
    type: ['null', boolean]
    label: Convert coordinates from scanner space to FreeSurfer (tkr) space
    inputBinding:
      prefix: --to-tkr
      position: 2

  # Overlay / curvature mode
  curv_file:
    type: ['null', File]
    label: Input scalar overlay file, such as thickness or curvature (-c mode)
    inputBinding:
      prefix: -c
      position: 3
  annot_file:
    type: ['null', File]
    label: Input annotation file
    inputBinding:
      prefix: --annot
      position: 4
  parcstats_file:
    type: ['null', File]
    label: Input parcellation stats file
    inputBinding:
      prefix: --parcstats
      position: 5
  label_file:
    type: ['null', File]
    label: Input label file (give label_name too)
    inputBinding:
      prefix: --label
      position: 6
  label_name:
    type: ['null', string]
    label: Name for the label in label_file
    inputBinding:
      position: 7

  # Combining surfaces
  combinesurfs:
    type: ['null', boolean]
    label: Combine two surfaces into one (give second_in_file)
    inputBinding:
      prefix: --combinesurfs
      position: 8

  # Other options
  vertex:
    type: ['null', boolean]
    label: Write the neighbours of each vertex (text output)
    inputBinding:
      prefix: -v
      position: 9
  da_num:
    type: ['null', int]
    label: Number of the data array to use (GIFTI input only)
    inputBinding:
      prefix: --da_num
      position: 10

outputs:
  converted:
    type: File
    outputBinding:
      glob: $(inputs.out_file)
  log:
    type: File
    outputBinding:
      glob: mris_convert.log
