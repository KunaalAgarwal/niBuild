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
    label: Input surface or overlay file
    inputBinding:
      position: 100
  out_file:
    type: string
    label: Output filename
    inputBinding:
      position: 101

  # Coordinate transform options
  to_scanner:
    type: ['null', boolean]
    label: Apply surface-to-scanner transform to coordinates
    inputBinding:
      prefix: --to-scanner
      position: 1
  to_tkr:
    type: ['null', boolean]
    label: Apply surface-to-tkr transform to coordinates
    inputBinding:
      prefix: --to-tkr
      position: 2

  # Overlay / curvature mode
  curv_file:
    type: ['null', File]
    label: Input curvature or overlay file (mris_convert -c mode)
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
    label: Input label file
    inputBinding:
      prefix: --label
      position: 6

  # Combining surfaces
  combinesurfs:
    type: ['null', boolean]
    label: Combine two surfaces into one
    inputBinding:
      prefix: --combinesurfs
      position: 7

  # Other options
  vertex:
    type: ['null', boolean]
    label: Write vertex data
    inputBinding:
      prefix: -v
      position: 8
  area:
    type: ['null', boolean]
    label: Write vertex area
    inputBinding:
      prefix: --area
      position: 9
  da_num:
    type: ['null', int]
    label: Print vertex number and area for vertex #
    inputBinding:
      prefix: --da_num
      position: 10
  volume:
    type: ['null', File]
    label: Volume for coordinate transform (use with --to-scanner)
    inputBinding:
      prefix: --volume
      position: 11

outputs:
  converted:
    type: File
    outputBinding:
      glob: $(inputs.out_file)
  log:
    type: File
    outputBinding:
      glob: mris_convert.log
