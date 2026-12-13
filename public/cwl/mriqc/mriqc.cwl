#!/usr/bin/env cwl-runner

# https://mriqc.readthedocs.io/en/stable/
# MRIQC: MRI quality control pipeline
#
# There is no baseCommand: the image starts mriqc itself, and the runner adds
# the arguments below to that. Naming the program here as well would run
# "mriqc mriqc <bids_dir> ...".
#
# The three positional arguments come first. --participant-label and
# --modalities take several values, so placed in front they would take the
# positional arguments as values too.

cwlVersion: v1.2
class: CommandLineTool

hints:
  DockerRequirement:
    dockerPull: nipreps/mriqc:26.1.1

requirements:
  EnvVarRequirement:
    envDef:
      # The runner points HOME at the output folder, and TemplateFlow looks
      # under HOME. The templates are in the image, at this path.
      TEMPLATEFLOW_HOME: /home/mriqc/.cache/templateflow

stdout: mriqc.log
stderr: mriqc.log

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
    default: mriqc
    label: Output directory
    inputBinding:
      position: 2
  analysis_level:
    type:
      type: enum
      symbols: [participant, group]
    default: participant
    label: Analysis level (participant/group)
    inputBinding:
      position: 3

  # Optional parameters
  participant_label:
    type:
      - 'null'
      - type: array
        items: string
    label: Participant labels (without sub- prefix)
    inputBinding:
      position: 4
      prefix: --participant-label
  # A list of text values: cwltool cannot bind a list whose items are a choice type.
  modalities:
    type:
      - 'null'
      - type: array
        items: string
    label: Modalities to process
    doc: Any of T1w, T2w, bold, dwi and FLAIR. MRIQC processes all of them when none is given.
    inputBinding:
      position: 4
      prefix: --modalities
  no_sub:
    type: ['null', boolean]
    label: Disable submission of quality metrics
    inputBinding:
      position: 4
      prefix: --no-sub
  dry_run:
    type: ['null', boolean]
    label: Build the workflow without running it
    inputBinding:
      position: 4
      prefix: --dry-run
  nprocs:
    type: ['null', int]
    label: Number of processors
    inputBinding:
      position: 4
      prefix: --nprocs
  mem_gb:
    type: ['null', int]
    label: Memory limit (GB)
    inputBinding:
      position: 4
      prefix: --mem-gb

outputs:
  output_directory:
    type: Directory
    outputBinding:
      glob: $(inputs.output_dir)
  log:
    type: File
    outputBinding:
      glob: mriqc.log
