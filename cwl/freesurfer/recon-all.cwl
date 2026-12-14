#!/usr/bin/env cwl-runner

# https://surfer.nmr.mgh.harvard.edu/fswiki/recon-all
# FreeSurfer complete cortical reconstruction pipeline

cwlVersion: v1.2
class: CommandLineTool
baseCommand: 'recon-all'
successCodes: [0, 137]

hints:
  DockerRequirement:
    dockerPull: freesurfer/freesurfer:7.4.1
  ResourceRequirement:
    ramMin: 8000
    coresMin: 1

requirements:
  EnvVarRequirement:
    envDef:
      SUBJECTS_DIR: $(runtime.outdir)
      FS_LICENSE: $(inputs.fs_license.path)
  # recon-all works in $SUBJECTS_DIR/<subject_id>, and SUBJECTS_DIR is the
  # output folder. To continue an existing subject, a copy of its folder is
  # placed there. subjects_dir may be that folder itself (named as the
  # subject, e.g. the output of an earlier recon-all step) or the folder that
  # holds it.
  InitialWorkDirRequirement:
    listing: |
      ${
        var dir = inputs.subjects_dir;
        if (dir.basename === inputs.subject_id) return [{entry: dir, writable: true}];
        var held = (dir.listing || []).filter(function (item) {
          return item["class"] === "Directory" && item.basename === inputs.subject_id;
        });
        return held.length ? [{entry: held[0], writable: true}] : [];
      }
  InlineJavascriptRequirement: {}

stdout: recon-all.log
stderr: recon-all.err.log

inputs:
  subjects_dir:
    type: Directory
    loadListing: shallow_listing
    label: FreeSurfer subjects directory
    doc: |
      For a new subject its content is not used. To continue an existing subject,
      give the folder that holds the subject's folder, or the subject's folder itself.
  fs_license:
    type: File
    label: FreeSurfer license file

  subject_id:
    type: string
    label: Subject identifier
    inputBinding:
      prefix: -s
  input_t1:
    type: ['null', File]
    label: Input T1-weighted image (leave empty to continue an existing subject)
    inputBinding:
      prefix: -i

  # Pipeline stage flags
  run_all:
    type: ['null', boolean]
    label: Run full pipeline (autorecon1 + autorecon2 + autorecon3)
    inputBinding:
      prefix: -all
  autorecon1:
    type: ['null', boolean]
    label: Run autorecon1 (motion correction, skull stripping, Talairach)
    inputBinding:
      prefix: -autorecon1
  autorecon2:
    type: ['null', boolean]
    label: Run autorecon2 (segmentation, surface generation, topology fix)
    inputBinding:
      prefix: -autorecon2
  autorecon3:
    type: ['null', boolean]
    label: Run autorecon3 (parcellation, statistics, cortical thickness)
    inputBinding:
      prefix: -autorecon3
  autorecon2_volonly:
    type: ['null', boolean]
    label: Run only the volume steps of autorecon2
    inputBinding:
      prefix: -autorecon2-volonly
  autorecon_hemi:
    type:
      - 'null'
      - type: enum
        symbols: [lh, rh]
    label: Run the surface steps (tessellation to parcellation statistics) for one hemisphere
    inputBinding:
      prefix: -autorecon-hemi
  hemi:
    type:
      - 'null'
      - type: enum
        symbols: [lh, rh]
    label: Process one hemisphere only (default is both)
    inputBinding:
      prefix: -hemi
  hires:
    type: ['null', boolean]
    label: Keep the native resolution of a sub-millimetre image
    inputBinding:
      prefix: -hires
  expert:
    type: ['null', File]
    label: Expert options file
    inputBinding:
      prefix: -expert
  extra_flags:
    type: string[]?
    label: Further recon-all flags, one per entry (e.g. -noskullstrip, -cw256, -noparcstats)
    inputBinding:
      position: 1

  # Optional inputs for pial surface refinement
  t2_image:
    type: ['null', File]
    label: T2-weighted image for pial surface refinement
    inputBinding:
      prefix: -T2
  flair_image:
    type: ['null', File]
    label: FLAIR image for pial surface refinement
    inputBinding:
      prefix: -FLAIR
  t2pial:
    type: ['null', boolean]
    label: Use T2 image for pial surface placement
    inputBinding:
      prefix: -T2pial
  flair_pial:
    type: ['null', boolean]
    label: Use FLAIR image for pial surface placement
    inputBinding:
      prefix: -FLAIRpial

  # Performance options
  openmp:
    type: ['null', int]
    label: Number of OpenMP threads
    inputBinding:
      prefix: -openmp
  parallel:
    type: ['null', boolean]
    label: Enable parallel processing where possible
    inputBinding:
      prefix: -parallel

outputs:
  subjects_output_dir:
    type: Directory
    outputBinding:
      glob: $(inputs.subject_id)
  log:
    type: File
    outputBinding:
      glob: recon-all.log
  err_log:
    type: File
    outputBinding:
      glob: recon-all.err.log
