#!/usr/bin/env cwl-runner

# https://fmriprep.org/en/stable/
# fMRIPrep: fMRI preprocessing pipeline
#
# There is no baseCommand: the image starts fmriprep itself, and the runner
# adds the arguments below to that. Naming the program here as well would run
# "fmriprep fmriprep <bids_dir> ...".
#
# The three positional arguments come first. --participant-label,
# --output-spaces and --ignore take several values, so placed in front they
# would take the positional arguments as values too.
#
# Every option below exists in fMRIPrep 24.1.1 and in 25.2.8.

cwlVersion: v1.2
class: CommandLineTool

hints:
  DockerRequirement:
    dockerPull: nipreps/fmriprep:25.2.8

requirements:
  EnvVarRequirement:
    envDef:
      # The runner points HOME at the output folder, and TemplateFlow looks
      # under HOME. The templates are in the image, at this path.
      TEMPLATEFLOW_HOME: /home/fmriprep/.cache/templateflow
  InitialWorkDirRequirement:
    listing:
      # fMRIPrep writes into the FreeSurfer subjects folder, so it gets a copy.
      - entry: $(inputs.fs_subjects_dir)
        writable: true

stdout: fmriprep.log
stderr: fmriprep.log

arguments:
  # Intermediate files go to the runner's scratch folder, not the output folder.
  - prefix: --work-dir
    valueFrom: $(runtime.tmpdir)/work
    position: 4

inputs:
  bids_dir:
    type: Directory
    label: BIDS dataset directory
    inputBinding:
      position: 1
  output_dir:
    type: string
    default: fmriprep
    label: Output directory
    inputBinding:
      position: 2
  analysis_level:
    type:
      type: enum
      symbols: [participant]
    default: participant
    label: Analysis level (participant)
    inputBinding:
      position: 3

  # FreeSurfer license: fMRIPrep does not start without one
  fs_license_file:
    type: File
    label: FreeSurfer license file
    inputBinding:
      position: 4
      prefix: --fs-license-file

  # Which data to process
  participant_label:
    type:
      - 'null'
      - type: array
        items: string
    label: Participant labels (without sub- prefix)
    inputBinding:
      position: 4
      prefix: --participant-label
  task_id:
    type: ['null', string]
    label: Task to process (without task- prefix)
    inputBinding:
      position: 4
      prefix: --task-id
  bids_filter_file:
    type: ['null', File]
    label: JSON file of BIDS input filters
    inputBinding:
      position: 4
      prefix: --bids-filter-file
  skip_bids_validation:
    type: ['null', boolean]
    label: Skip BIDS validation
    inputBinding:
      position: 4
      prefix: --skip-bids-validation

  # What to produce
  output_spaces:
    type:
      - 'null'
      - type: array
        items: string
    label: Output spaces (e.g., MNI152NLin2009cAsym:res-2)
    doc: >-
      Spaces to resample the results to; fMRIPrep uses MNI152NLin2009cAsym when
      none is given. The run has no network access, so a standard space must be
      one of the templates in the image: MNI152NLin2009cAsym, MNI152NLin6Asym,
      OASIS30ANTs, fsaverage or fsLR.
    inputBinding:
      position: 4
      prefix: --output-spaces
  cifti_output:
    type:
      - 'null'
      - type: enum
        symbols: [91k, 170k]
    label: CIFTI output (number of grayordinates)
    inputBinding:
      position: 4
      prefix: --cifti-output
  level:
    type:
      - 'null'
      - type: enum
        symbols: [minimal, resampling, full]
    label: Processing level (default full)
    inputBinding:
      position: 4
      prefix: --level
  anat_only:
    type: ['null', boolean]
    label: Run the anatomical workflows only
    inputBinding:
      position: 4
      prefix: --anat-only
  boilerplate_only:
    type: ['null', boolean]
    label: Write the methods text only, without processing
    inputBinding:
      position: 4
      prefix: --boilerplate-only

  # How to process
  # A list of text values: cwltool cannot bind a list whose items are a choice type.
  ignore:
    type:
      - 'null'
      - type: array
        items: string
    label: Parts of the dataset to ignore
    doc: >-
      Any of fieldmaps, slicetiming, sbref, t2w, flair and fmap-jacobian. The
      matching parts of the workflow are left out.
    inputBinding:
      position: 4
      prefix: --ignore
  skull_strip_t1w:
    type:
      - 'null'
      - type: enum
        symbols: [auto, skip, force]
    label: T1w skull stripping (default force)
    inputBinding:
      position: 4
      prefix: --skull-strip-t1w
  fs_no_reconall:
    type: ['null', boolean]
    label: Disable FreeSurfer surface reconstruction
    inputBinding:
      position: 4
      prefix: --fs-no-reconall
  fs_subjects_dir:
    type: ['null', Directory]
    label: Existing FreeSurfer subjects directory to reuse
    doc: >-
      A FreeSurfer subjects folder to reuse. fMRIPrep works on a copy of it,
      so the folder given here is not changed.
    inputBinding:
      position: 4
      prefix: --fs-subjects-dir

  # Resources
  nprocs:
    type: ['null', int]
    label: Number of processors
    inputBinding:
      position: 4
      prefix: --nprocs
  omp_nthreads:
    type: ['null', int]
    label: Threads per process
    inputBinding:
      position: 4
      prefix: --omp-nthreads
  mem_mb:
    type: ['null', int]
    label: Memory limit (MB)
    inputBinding:
      position: 4
      prefix: --mem-mb
  low_mem:
    type: ['null', boolean]
    label: Reduce memory use (uses more disk space)
    inputBinding:
      position: 4
      prefix: --low-mem

  notrack:
    type: ['null', boolean]
    label: Do not send usage tracking information
    inputBinding:
      position: 4
      prefix: --notrack

outputs:
  output_directory:
    type: Directory
    outputBinding:
      glob: $(inputs.output_dir)
  log:
    type: File
    outputBinding:
      glob: fmriprep.log
