#!/usr/bin/env cwl-runner

# https://fmripost-aroma.readthedocs.io/
# fMRIPost-AROMA: ICA-AROMA denoising of fMRIPrep output
#
# This is the maintained ICA-AROMA. fMRIPrep ran ICA-AROMA itself up to
# version 23.0; since then the method lives in this program, which works on
# what fMRIPrep wrote.
#
# There is no baseCommand: the image starts fmripost-aroma itself, and the
# runner adds the arguments below to that.
#
# The three positional arguments come first. --participant-label,
# --denoising-method and --output-spaces take several values, so placed in
# front they would take the positional arguments as values too.
#
# Every option below exists in fMRIPost-AROMA 26.0.0.

cwlVersion: v1.2
class: CommandLineTool

hints:
  DockerRequirement:
    dockerPull: nipreps/fmripost-aroma:26.0.0

requirements:
  EnvVarRequirement:
    envDef:
      # The runner points HOME at the output folder, and TemplateFlow looks
      # under HOME. The templates are in the image, at this path.
      TEMPLATEFLOW_HOME: /home/fmripost_aroma/.cache/templateflow

stdout: fmripost_aroma.log
stderr: fmripost_aroma.log

arguments:
  # Intermediate files go to the runner's scratch folder, not the output folder.
  - prefix: --work-dir
    valueFrom: $(runtime.tmpdir)/work
    position: 4

inputs:
  bids_dir:
    type: Directory
    label: fMRIPrep output directory (or the raw BIDS dataset)
    doc: >-
      Either the output folder of fMRIPrep, which must then hold the BOLD
      series in the space MNI152NLin6Asym:res-2 (leave fmriprep_dir empty), or
      the raw BIDS dataset (give the fMRIPrep output folder as fmriprep_dir).
    inputBinding:
      position: 1
  output_dir:
    type: string
    default: fmripost_aroma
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

  fmriprep_dir:
    type: ['null', Directory]
    label: fMRIPrep output directory, when bids_dir is the raw dataset
    doc: >-
      Passed as --derivatives fmriprep=<folder>. With it, fMRIPrep's minimal
      output is enough: series that fMRIPrep did not write are generated from
      the raw BOLD series.
    inputBinding:
      position: 4
      prefix: --derivatives
      valueFrom: fmriprep=$(self.path)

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
    doc: >-
      One flat object of entity names and values, such as {"task": "rest",
      "run": 1}. Unlike fMRIPrep's filter file it is not keyed by data type.
    inputBinding:
      position: 4
      prefix: --bids-filter-file
  skip_bids_validation:
    type: ['null', boolean]
    label: Skip BIDS validation
    inputBinding:
      position: 4
      prefix: --skip-bids-validation

  # ICA-AROMA
  melodic_dimensionality:
    type: ['null', int]
    label: Number of MELODIC components (positive = exact, negative = maximum)
    inputBinding:
      position: 4
      prefix: --melodic-dimensionality
  melodic_seed:
    type: ['null', int]
    label: Seed for MELODIC, for a reproducible decomposition
    inputBinding:
      position: 4
      prefix: --melodic-seed
  # A list of text values: cwltool cannot bind a list whose items are a choice type.
  denoising_method:
    type:
      - 'null'
      - type: array
        items: string
    label: Denoising methods to apply (aggr, nonaggr, orthaggr)
    doc: >-
      Any of aggr, nonaggr and orthaggr. Without one, the components are
      classified and the confounds are written, but no denoised series.
    inputBinding:
      position: 4
      prefix: --denoising-method
  error_on_warnings:
    type: ['null', boolean]
    label: Stop when a check of the inputs or of the result fails
    inputBinding:
      position: 4
      prefix: --error-on-warnings

  # What to produce
  output_spaces:
    type:
      - 'null'
      - type: array
        items: string
    label: Spaces of the denoised series (default MNI152NLin6Asym:res-2)
    doc: >-
      Spaces to write the denoised BOLD series in: TemplateFlow templates such
      as MNI152NLin6Asym:res-2, T1w (the anatomical reference) or func (the
      BOLD reference). Each is taken from fMRIPrep's output or generated from
      the raw BOLD series. The run has no network access, so a template must
      be one of those in the image.
    inputBinding:
      position: 4
      prefix: --output-spaces
  cifti_output:
    type:
      - 'null'
      - type: enum
        symbols: [91k, 170k]
    label: Also denoise fMRIPrep's CIFTI series (number of grayordinates)
    doc: fMRIPrep must have been run with the same CIFTI output.
    inputBinding:
      position: 4
      prefix: --cifti-output
  dummy_scans:
    type: ['null', int]
    label: Number of initial volumes to discard (default automatic)
    inputBinding:
      position: 4
      prefix: --dummy-scans
  boilerplate_only:
    type: ['null', boolean]
    label: Write the methods text only, without processing
    inputBinding:
      position: 4
      prefix: --boilerplate-only

  # Series generated from the raw BOLD series (bids_dir is the raw dataset)
  # Lists of text values: cwltool cannot bind a list whose items are a choice type.
  ignore:
    type:
      - 'null'
      - type: array
        items: string
    label: Steps to skip when a series is generated from the raw BOLD series
    doc: >-
      Any of slicetiming and fmap-jacobian. By default fMRIPost-AROMA repeats
      what fMRIPrep did, as read from fMRIPrep's output.
    inputBinding:
      position: 4
      prefix: --ignore
  force:
    type:
      - 'null'
      - type: array
        items: string
    label: Processing choices to force
    doc: >-
      Any of resample (generate every series from the raw BOLD series, also
      those fMRIPrep wrote), slicetiming and fmap-jacobian. A step cannot be
      both ignored and forced.
    inputBinding:
      position: 4
      prefix: --force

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

  random_seed:
    type: ['null', int]
    label: Random seed for the workflow
    inputBinding:
      position: 4
      prefix: --random-seed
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
      glob: fmripost_aroma.log
