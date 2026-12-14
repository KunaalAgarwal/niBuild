#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/mris_expand
# Expand a surface outward along its normals

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'mris_expand'

hints:
  DockerRequirement:
    dockerPull: freesurfer/freesurfer:7.4.1

requirements:
  InlineJavascriptRequirement: {}
  EnvVarRequirement:
    envDef:
      - envName: SUBJECTS_DIR
        envValue: $(inputs.subjects_dir.path)
      - envName: FS_LICENSE
        envValue: $(inputs.fs_license.path)
  # mris_expand looks for its other files next to the input surface, under the
  # surface's hemisphere prefix: with -thickness it reads <hemi>.thickness,
  # <hemi>.pial and <hemi>.sphere. The files are placed side by side under
  # those names.
  InitialWorkDirRequirement:
    listing: |
      ${
        var hemi = inputs.in_file.basename.split(".")[0];
        var items = [{entry: inputs.in_file, entryname: inputs.in_file.basename}];
        if (inputs.thickness_file) items.push({entry: inputs.thickness_file, entryname: hemi + ".thickness"});
        if (inputs.pial_file) items.push({entry: inputs.pial_file, entryname: hemi + ".pial"});
        if (inputs.sphere_file) items.push({entry: inputs.sphere_file, entryname: hemi + ".sphere"});
        return items;
      }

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
    label: Input surface file (FreeSurfer naming, e.g. lh.white)
    inputBinding:
      position: 1
      valueFrom: $(self.basename)
  distance:
    type: double
    label: Distance to expand in mm (a fraction of the thickness in thickness mode)
    inputBinding:
      position: 2
  out_file:
    type: string
    label: Output surface file (e.g. lh.graymid)
    inputBinding:
      position: 3

  # Thickness mode
  thickness:
    type: ['null', boolean]
    label: Expand by a fraction of cortical thickness instead of mm
    doc: Needs thickness_file, pial_file and sphere_file of the same hemisphere.
    inputBinding:
      prefix: -thickness
      position: 0
  thickness_file:
    type: ['null', File]
    label: Thickness file of the hemisphere (e.g. lh.thickness), for thickness mode
  pial_file:
    type: ['null', File]
    label: Pial surface of the hemisphere (e.g. lh.pial), for thickness mode
  sphere_file:
    type: ['null', File]
    label: Sphere surface of the hemisphere (e.g. lh.sphere), for thickness mode

  # Options
  smooth_averages:
    type: ['null', int]
    label: Smooth the expanded surface this many times
    inputBinding:
      prefix: -A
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
