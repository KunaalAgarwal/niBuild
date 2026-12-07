# niBuild: A FAIR Web-Based GUI for Multi-Modal Neuroimaging Workflow Construction
# Towards FAIR multi-modal neuroimaging analysis

**Core contribution:** A zero-installation, client-side web application enabling visual construction of neuroimaging analysis workflows across modalities (structural MRI, fMRI, diffusion MRI, PET, ASL) with native CWL v1.2 export, per-tool Docker containerization, and Workflow RO-Crate 1.0 packaging.

large contributions by niBuild
- Browser-based GUI
- BIDS integration
- Singularity and docker container outputs
- Research-object crate formatted output
- Custom workflow nodes
- Prebuilt workflows (ex. fmriprep, feat, fslanat)
  - Customizability of prebuilt workflows
- Persistence of workflows
- CWL uploads
- Staged changes allows for fine-grained editing of workflows

## Introduction
No actual sections these are just the ideas to touch on and likely represent distinct paragraphs

### State of Neuroimaging
- Neuroimaging modalities: structural MRI, functional MRI, diffusion MRI, PET, ASL — each with distinct acquisition, preprocessing, and analysis requirements
- Utility of neuroimaging in clinical diagnosis, cognitive neuroscience research, surgical planning, longitudinal disease tracking
- Go specific into the modalities and what each enables

### State of Neuroimaging Analysis
- How researchers currently perform analyses: command-line tools, scripting, pipeline frameworks
- Major software libraries: FSL (Jenkinson et al., 2012), AFNI (Cox, 1996), FreeSurfer (Fischl, 2012), ANTs (Avants et al., 2011), MRtrix3 (Tournier et al., 2019), SPM (Penny et al., 2011)
- Why researchers use these tools: each library has strengths in different domains (FSL for diffusion/ICA, AFNI for statistical modeling, FreeSurfer for cortical reconstruction, ANTs for registration, MRtrix3 for tractography)
- Pipeline frameworks: Nipype (Gorgolewski et al., 2011) provides Python-based uniform interfaces but requires programming expertise

### Issues

**Technical barriers:**
- **Lack of reproducibility**:
    - Eklund et al. (2016) found standard fMRI statistical methods produced inflated false-positive rates (up to 70% instead of expected 5%), calling into question ~40,000 published studies
    - **Forking paths problem**: Botvinik-Nezer et al. (2020) showed 70 independent teams analyzing the same fMRI dataset reached substantially different conclusions, highlighting how "researcher degrees of freedom" in analysis choices affect outcomes
- **Lack of standardization**: No universal workflow format; labs use ad-hoc scripts, proprietary formats, or framework-specific code
- **Environment variability**: Software versioning, OS differences, floating-point handling, library dependencies all produce different results on different machines
- **Lack of transparency**: Carp (2012) documented widespread gaps in methods reporting in the fMRI literature — preprocessing choices are often underspecified or omitted

**Accessibility barrier:**
- Esoteric nature of neuroimaging analysis tools — physicians, psychologists, students, and other non-programming researchers face a steep learning curve
- Most tools require command-line fluency and scripting ability, decreasing usability and limiting the utility of neuroimaging to technically skilled researchers

### FAIR Principles as the Solution
- FAIR (Findable, Accessible, Interoperable, Reusable) framework (Wilkinson et al., 2016) has been established to address reproducibility and data sharing challenges
- FAIR has yet to be vigorously and fully applied to the field of neuroimaging analysis evidenced by the reproducibility crisis
- FAIR implementations in neuroimaging:
    - BIDS (Gorgolewski et al., 2016) addresses data organization; go into some depth about the concepts and utility of BIDS

Introduce key existing competitors (Porcupine, LONI Pipeline, NiWrap/Styx, Nipype) but emphasize how all fall short in at least one of the problems described previously

---

## Implementation/Architecture/Design (Methods)

### 1. Overview of niBuild

**What niBuild offers:**
- Zero-installation web application
- Visual drag-and-drop interface for constructing neuroimaging analysis workflows
- 145 CWL tool definitions across 9 neuroimaging libraries (FSL, AFNI, ANTs, FreeSurfer, MRtrix3, Connectome Workbench, fMRIPrep, MRIQC, AMICO)
- Native CWL v1.2 export with advanced workflow constructs
- Self-contained Workflow RO-Crate 1.0 export bundles with three execution paths: Docker, Singularity/Apptainer, or direct cwltool
- Design-time type and file format compatibility validation
- Live CWL preview panel with real-time syntax-highlighted workflow generation
- Client-side BIDS dataset integration
- Reusable custom workflow composition

**Documentation and availability:**
- Open-source under MIT license
    - niBuild's modular and extensible architecture lends to further expansion through community engagement
- Provide
    - Live demo: https://kunaalagarwal.github.io/niBuild/
    - Repository: https://github.com/KunaalAgarwal/niBuild
    - Documentation: <insert developer documentation>; <insert user documentation>
        - Potentially provide .claude/* as developer documentation

> **Figure 1**: Composite of niBuild UI

### 2. Core Design and Implementation

This section describes the core workflow construction model: the DAG structure, node representation, edge wiring, and the exported bundle. Together these form the foundation on which all other features build.

**Motivation for Common Workflow Language (CWL):**
- CWL is a declarative, language-agnostic standard (IETF RFC track) that defines workflows independently of any specific programming language or execution engine
- Natural mapping from visual graph model to YAML — users don't need to understand programming concepts, just input/output relationships
- Multiple execution engines (cwltool, Toil, Arvados) vs. single-engine alternatives (Nextflow, Snakemake)
- Broad life sciences adoption (GA4GH)
- Open standard vs. proprietary formats

> **Figure 2**: Composite of CWL scripts

#### Workflow-level

The workflow canvas is a directed acyclic graph (DAG). Topological ordering via Kahn's algorithm ensures cycle detection before CWL generation.
The graph maps directly to a CWL Workflow object: nodes become workflow steps, edges become step input sources.

#### Nodes

**What a node represents:**
- Each node represents a single neuroimaging tool operation (CommandLineTool in CWL)
- Nodes can also represent complete preprocessing pipelines as single operations (fMRIPrep, recon-all, TBSS, etc.)

**Data stored in each node:**
- Parameters: user-configured scalar values (thresholds, flags, options) — stored in `node.data.parameters` as JSON
- Inputs and outputs: typed ports (File, string, int, double, boolean) parsed from CWL definitions
- Docker version: user-configurable per-node version pinning (e.g., `brainlife/fsl:6.0.5`)
    - Per-tool Docker containers with pinned versions ensure byte-identical execution and address the "similar environment" problem (Merkel, 2014)

**Persistence:** Workspace state (all nodes and edges) persists to browser localStorage via debounced writes

**CWL-as-ground-truth architecture:**
- CWL files (`public/cwl/`) define ALL parameters, types, and Docker images — parsed at runtime by `cwlParser.js`
- Thin annotation layer (`toolAnnotations.js`) provides only metadata CWL can't express: UI labels, accepted file extensions, menu organization, documentation URLs
- Merge layer (`toolRegistry.js`) combines both into single API via `getToolConfigSync()`
- Result: all simple scalar parameters automatically appear in the node parameter modal without manual duplication

#### Edges

Edges represent data dependencies between two tool operations — the output of one step becomes the input of another.
- Edge mappings become `in:` entries on the target step, with `source:` pointing to the source step's output
- Both required and optional wired inputs are connected to upstream step outputs in the generated CWL
- Non-wired inputs are pure parameters for that operation and are either scalar values or file types

**Wiring and validation:**
- User connects two nodes on canvas → EdgeMappingModal opens → user maps specific source outputs to target inputs
- **Type and format compatibility validation**: When mapping outputs to inputs, the system validates both data type compatibility and file format compatibility
    - Type compatibility checking: output type must be compatible with input type (File → File, string → string, etc.)
    - File extension validation: 11 neuroimaging format categories (NIfTI, GIFTI, CIFTI, FreeSurfer surfaces, FreeSurfer annotations, FreeSurfer labels, tract files, connectome files, text/CSV, transform files, AFNI formats) with a compatibility matrix that encodes which format categories can interoperate (e.g., NIfTI and AFNI formats are cross-compatible; GIFTI and FreeSurfer surfaces are cross-compatible)
    - Incompatible mappings produce warnings with explanations; users can override when formats are compatible through implicit conversion

#### Output: Workflow RO-Crate Bundle

**What gets exported — anatomy of an RO-Crate bundle (`.crate.zip`):**

> **Figure 3**: Skeleton diagram of RO-Crate bundle structure

**Three execution paths and why:**
1. **Docker-based**: Dockerfile packages cwltool with Docker-in-Docker support. Users need only Docker + Python 3. Addresses the "anyone should be able to run this" goal.
2. **Singularity/Apptainer-based**: For HPC environments where Docker is unavailable due to security restrictions. The bundle includes a `Singularity.def` recipe that builds an orchestration container with cwltool pre-installed, a `run_singularity.sh` entrypoint script that invokes `cwltool --singularity` to execute each workflow step inside its own Singularity container, and a `prefetch_images_singularity.sh` script that converts all required Docker images to SIF format for offline or air-gapped HPC execution. This path is particularly important for large-cohort studies (e.g., UK Biobank-scale analyses) where institutional computing clusters mandate Singularity/Apptainer over Docker.
3. **Direct cwltool**: For technical users who already have a CWL runner installed. More flexible, allows custom execution configuration.

**Dockerfile generation:**
- Dynamically generated from the workflow graph — includes only the Docker images actually used in the workflow
- `prefetch_images.sh` pre-pulls all container images for offline execution
- `run.sh` invokes cwltool with appropriate flags

**RO-Crate metadata (`ro-crate-metadata.json`):**
- Conforms to Workflow RO-Crate 1.0 profile (Soiland-Reyes et al., 2022)
- JSON-LD `@graph` structure describing workflow, tools, Docker images, Singularity files, and documentation URLs
- Enables automated discovery when deposited in WorkflowHub
- Bundles can be stored in repositories with DOI assignment (OSF, Zenodo)

### 3. Extending Workflow Construction

The core workflow → nodes → edges model described above handles the majority of neuroimaging analysis design. This section describes capabilities that extend that foundation: advanced CWL constructs that increase workflow expressiveness, and integration features that connect workflows to data standards and enable reuse.

#### Advanced CWL Workflow Constructs

Each feature is framed around the research problem it solves:

**Scatter/batch processing** (CWL `ScatterFeatureRequirement`):
- *Problem*: Researchers need to process multiple subjects through the same pipeline
- *Solution*: Scatter toggle on any node — input type becomes `File[]`, step gets `scatter: [input_name]` for parallel execution over input arrays
- BFS propagation: scatter status automatically propagates to downstream nodes via breadth-first search, ensuring that downstream steps correctly receive array-typed inputs without manual configuration
- Visual ↻ badge on scattered nodes

**Conditional step execution** (CWL `when` expressions):
- *Problem*: Some pipeline steps should only execute based on intermediate results (e.g., skip distortion correction if no fieldmap available)
- *Solution*: Conditional expression builder — select input + write condition (e.g., `$(inputs.overlay == true)`)
- Conditional step outputs typed as nullable with `pickValue: first_non_null`
- Visual ? badge on conditional nodes

**Inline JavaScript expressions** (CWL `valueFrom`):
- *Problem*: Inputs sometimes need runtime transformation (e.g., deriving output filename from input filename)
- *Solution*: Per-parameter fx toggle with expression input and predefined templates
- Visual fx badge on nodes with expressions

**Multiple input sources** (CWL `MultipleInputFeatureRequirement` / `linkMerge`):
- *Problem*: Some tools accept merged outputs from multiple upstream steps (e.g., combining registered images from parallel branches)
- *Solution*: Per-input linkMerge dropdown (merge_flattened / merge_nested) in parameter modal
- Wired input tracking shows source labels so users can verify multi-source connections

#### BIDS Integration

- *Problem*: Researchers downloading datasets from repositories like OpenNeuro (Markiewicz et al., 2021) must manually specify file paths and metadata for each subject, session, and modality — an error-prone process that breaks the link between standardized data and reproducible analysis
- *Solution*: Client-side BIDS directory parsing enables a direct workflow from dataset download to analysis without manual file specification
- Implementation uses the browser `webkitdirectory` API to scan an entire BIDS dataset in a single pass, extracting the directory hierarchy, entity-based filenames (subject, session, task, run), and JSON sidecar metadata
- Tiered validation provides immediate feedback: errors (missing `dataset_description.json`, invalid structure), warnings (inconsistent datatypes across subjects, missing sidecars), and informational messages (dataset summary statistics)
- A selection modal allows users to filter by subject, session, datatype, and suffix — selected files become typed BIDS input nodes on the workflow canvas with all metadata preserved
- At export time, BIDS configuration is included in the RO-Crate bundle alongside a Python resolver script that maps BIDS entity patterns to actual file paths at runtime

#### Custom Workflow Composition

- *Problem*: Carp (2012) documented that methods sections frequently describe preprocessing as "standard" without specifying what that means. Researchers build the same sub-pipelines repeatedly across studies with no mechanism to ensure consistency or capture what "standard preprocessing" actually entails
- *Solution*: Users can build a multi-node sub-workflow (e.g., a structural preprocessing pipeline: brain extraction → bias correction → segmentation → registration), save it as a named custom workflow, and reuse it as a single node in subsequent workflows
- Custom workflows appear in the tool menu alongside standard tools and are dragged onto the canvas like any other node. A multi-step parameter editor allows configuration of all internal node parameters without expanding the sub-graph on canvas
- At CWL generation time, custom workflow nodes are expanded into their internal sub-graphs with remapped IDs and re-wired edge mappings, so the exported CWL is fully self-contained — no external dependencies or nested workflow references
- Custom workflows are stored in browser localStorage and persist across sessions. This provides a mechanism for individual researchers to standardize their own preprocessing conventions and apply them consistently across studies

---

## Examples (results)

### 1. Implemented Operations
Background on each library: FSL (Jenkinson et al., 2012) — strengths in diffusion, ICA, general-purpose preprocessing. AFNI (Cox, 1996) — statistical modeling, connectivity analysis. FreeSurfer (Fischl, 2012) — cortical surface reconstruction, parcellation. ANTs (Avants et al., 2011) — state-of-the-art registration, segmentation. MRtrix3 (Tournier et al., 2019) — diffusion processing, tractography. Connectome Workbench (Marcus et al., 2011) — CIFTI/surface-based analysis. fMRIPrep (Esteban et al., 2019) — robust automated fMRI preprocessing. MRIQC (Esteban et al., 2017) — automated image quality control. AMICO (Daducci et al., 2015) — microstructure modeling from diffusion data.
Highlight important operations within each library.

>**Table 1.** All 145 implemented tools organized by imaging modality and library

Highlight in verbal-form the pre-built pipelines/workflows which can be incorporated into larger custom workflows or used alone.

| Pipeline | Library | Function |
|----------|---------|----------|
| fMRIPrep | nipreps | Automated robust fMRI preprocessing — motion correction, field unwarping, normalization, brain extraction (Esteban et al., 2019) |
| MRIQC | nipreps | Automated image quality control with visual reports (Esteban et al., 2017) |
| recon-all | FreeSurfer | Complete cortical reconstruction and parcellation, 6–24 hours per subject (Fischl, 2012) |
| fsl_anat | FSL | Structural T1 processing: reorientation, bias correction, registration, segmentation |
| antsCorticalThickness.sh | ANTs | Full DiReCT cortical thickness pipeline (N4, extraction, segmentation, registration) |
| TBSS (5 steps) | FSL | Tract-based spatial statistics for voxelwise diffusion analysis (Smith et al., 2006) |
| oxford_asl | FSL | Complete ASL perfusion quantification pipeline |
| siena / sienax | FSL | Longitudinal and cross-sectional brain volume estimation |


### Validation of Comprehensiveness

Raw tool counts can be inflated by internal utility commands — cf. NiWrap's 1,900+ operations which include low-level wrappers. To demonstrate genuine comprehensiveness, we validate coverage against two complementary frameworks: (1) literature-defined analytical stages that any neuroimaging workflow tool should support, and (2) established multi-modal pipelines that represent current best practices. We also reemphasize niBuild's open-source and extensible architecture: adding a new tool requires only a CWL file and a brief annotation entry, lowering the barrier for community contributions.

#### Coverage of literature-defined analytical stages

**Literature-defined analytical stages:**
- Fischl (2012) — defines standard structural pipeline stages
- Poldrack et al. (2011) — canonical reference for fMRI preprocessing steps
- Esteban et al. (2019) — fMRIPrep minimal preprocessing definition
- Tournier et al. (2019) — MRtrix3 diffusion processing stages
- Jones (2010) — diffusion MRI theory, methods, and processing stages
- Carp (2012) — documents common preprocessing choices in published fMRI literature
- Botvinik-Nezer et al. (2020) — the "plurality of worlds" in analysis choices

> **Table 1**: Map niBuild's 145 tools to the analytical stages defined by the above references, showing coverage across modalities. This demonstrates that niBuild covers the stages researchers actually use, not just a long list of commands.

#### Coverage of established pipelines
> **Table 2**: Map niBuild's 145 tools to the analytical stages defined by the above references, showing coverage across modalities. This demonstrates that niBuild covers the stages researchers actually use, not just a long list of commands.

**Coverage validation against established pipelines:**

*HCP Minimal Preprocessing Pipelines (Glasser et al., 2013)* — six named pipelines:

| HCP Pipeline | Goals | niBuild Coverage |
|--------------|-------|------------------|
| PreFreeSurfer | Undistorted native structural volume, T1w/T2w alignment, bias correction, MNI registration | bet, fast, flirt, fnirt, fsl_anat, N4BiasFieldCorrection |
| FreeSurfer | Volume segmentation, cortical surface reconstruction, surface registration | recon-all, mri_convert, mris_preproc |
| PostFreeSurfer | NIFTI/GIFTI conversion, surface registration, myelin maps | wb_command operations, mri_convert |
| fMRIVolume | Distortion removal, motion realignment, fMRI-to-structural registration, bias reduction, normalization | mcflirt, flirt, topup, 3dvolreg, N4BiasFieldCorrection |
| fMRISurface | Volume timeseries to CIFTI grayordinates | wb_command cifti operations |
| DiffusionPreprocessing | b0 normalization, EPI distortion removal, eddy correction, motion correction | topup, eddy, dtifit, mrconvert |

*fMRIPrep (Esteban et al., 2019)* — minimal preprocessing: motion correction, field unwarping, normalization, bias field correction, brain extraction → all covered via individual tools, plus fMRIPrep itself available as a single node

*UK Biobank Pipeline (Alfaro-Almagro et al., 2018)* — six modalities (T1, T2 FLAIR, resting fMRI, task fMRI, diffusion, SWI) → niBuild covers processing stages for all except SWI-specific tools

*TBSS (Smith et al., 2006)* — non-linear registration + skeleton projection → complete 5-step TBSS available as single node plus individual steps

### Validation by Reproduction

Validate niBuild-constructed workflows by applying them to established neuroimaging datasets. For each: describe the study context, dataset, modality, and pipeline; show the niBuild workflow canvas; define success criteria; present results.

1. **Flanker Task — ds000102** (Kelly et al., 2008)
    - *What they were trying to see*: Competition between functional brain networks mediating behavioral variability — anterior cingulate and prefrontal activation for incongruent vs. congruent trials
    - *Modality*: Task fMRI
    - *Dataset*: OpenNeuro ds000102 — 26 healthy adults performing a slow event-related Eriksen Flanker task (2 runs per subject)
    - *Pipeline*: FSL FEAT pipeline — bet (brain extraction on T1w) → mcflirt (motion correction) → fslmaths (spatial smoothing, temporal filtering, intensity normalization) → flirt (functional-to-structural registration) → fnirt (structural-to-MNI registration) → film_gls/feat (first-level GLM with incongruent > congruent contrast + temporal derivative + 6 motion regressors) → flameo/feat (group-level mixed effects)
    - *Success criteria*: Significant activation clusters in anterior cingulate cortex (ACC) and dorsolateral prefrontal cortex (DLPFC) for the incongruent > congruent contrast, with spatial overlap to published activation maps assessed via Dice coefficient or peak coordinate concordance
    - *Validation approach*: Reproduces the original analysis from Kelly et al. (2008), with ground truth from the published activation maps. This pipeline is extensively documented in Neurodesk and Andy's Brain Book tutorials, providing additional reference implementations for comparison.

> **Figure 6**: Composite of Flanker task

2. **VBM Preprocessing Pipeline: Alzheimer's Disease — OASIS-1** (Marcus et al., 2007)
    - *What we are demonstrating*: A complete VBM preprocessing pipeline from raw T1-weighted structural MRI through to smoothed, modulated gray matter probability maps in MNI standard space — the standard single-subject preprocessing that precedes any group-level VBM analysis
    - *Modality*: Structural MRI
    - *Dataset*: OASIS-1 cross-sectional (Marcus et al., 2007) — 135 cognitively normal controls (CDR=0) and 100 individuals with dementia (CDR≥0.5), T1-weighted structural MRI
    - *Pipeline (truncated at single-subject level)*: bet (brain extraction on T1w) → fast (tissue segmentation on brain-extracted T1 to produce gray matter probability maps) → flirt (affine registration of brain-extracted T1 to MNI152) → fnirt (nonlinear registration of brain-extracted T1 to MNI152, initialized with FLIRT affine) → applywarp (apply FNIRT warp field to GM probability map, transforming it into MNI space) → fslmaths (Jacobian modulation of warped GM) → fslmaths (spatial smoothing)
    - *Success criteria*: Visual quality assessment of preprocessing outputs at each stage — correct skull stripping with brain tissue preserved and non-brain tissue removed, accurate three-class tissue segmentation with distinct GM/WM/CSF probability maps, and successful nonlinear registration to MNI standard space with anatomical landmarks aligned to the template
    - *Validation approach*: The figure shows the niBuild-constructed workflow alongside a progression of neuroimages at key preprocessing stages for a representative subject, visually demonstrating that each tool in the pipeline ran correctly and produced expected output. This validates niBuild's ability to construct and export a multi-step structural neuroimaging workflow with correct inter-tool wiring.
    - *Complementarity with Flanker*: Covers entirely different tool set (fast, applywarp vs. feat/film_gls, flameo), different modality (structural vs. functional), and different analytical paradigm (preprocessing morphometry pipeline vs. task-evoked BOLD activation analysis)

> **Figure 7**: Composite of VBM Alzheimer's preprocessing pipeline

---

## Discussion

### Resolving the Problems from the Introduction

**How niBuild solves the technical barriers:**
- *Reproducibility*: Per-tool Docker containers with pinned versions ensure byte-identical execution across environments. Singularity/Apptainer support extends this guarantee to HPC clusters where Docker is unavailable.
- *Standardization*: CWL as an open, language-agnostic standard (IETF RFC track) replaces ad-hoc scripts and proprietary formats. BIDS integration connects standardized data organization directly to standardized workflow execution.
- *Transparency / code sharing*: Exported job template captures every parameter value; RO-Crate bundles are self-contained and shareable as single files. The live CWL preview further supports transparency by making the generated workflow visible during construction, not just at export.
- *Environment similarity*: Docker and Singularity containerization eliminate OS, library version, and floating-point handling differences. Per-tool containers avoid the monolithic approach where a single environment update can break an entire pipeline.
- *Forking paths*: All analysis decisions are explicit in the visual graph and exported CWL/YAML. Custom workflow composition ensures that "standard preprocessing" is a defined, inspectable sub-graph rather than an underspecified label. Future multiverse analysis support will directly address systematic exploration of the decision space.

**How niBuild solves the accessibility barrier:**
- Zero-installation web app — no command-line fluency required
- Visual drag-and-drop interface with design-time validation catches errors during construction, not at execution time
- Live CWL preview provides educational value — researchers learn CWL concepts through the visual interface
- Prebuilt pipeline nodes (fMRIPrep, recon-all, etc.) let non-technical users leverage expert-designed pipelines
- BIDS integration eliminates manual file path specification — researchers can go from downloading a dataset on OpenNeuro to analyzing it without writing any configuration files
- Custom workflow composition allows labs to encode their preprocessing conventions once and reuse them, reducing the learning curve for new lab members

### Core Contributions in Terms of FAIR

- **Findable**:
    - Workflow RO-Crate 1.0 bundles with JSON-LD metadata enable automated discovery via WorkflowHub
    - Bundles can be stored in repositories that assign document object identifiers (DOIs), such as OSF or Zenodo, enabling citation and retrieval
- **Accessible**:
    - niBuild is a zero-installation web application accessible from any modern browser. No account creation or software installation is required to design workflows.
    - Exported workflows follow the Common Workflow Language (CWL) open standard, executable on multiple CWL-compliant engines (cwltool, Toil, Arvados) that are freely and widely available
    - Three execution paths (Docker, Singularity/Apptainer, direct cwltool) ensure workflows can run in any computing environment — from a personal laptop to an institutional HPC cluster
    - The job template (.yml) file records all configured parameter values, enabling transparent provenance tracking of analysis decisions
    - The exported bundle includes a README with step-by-step execution instructions for all three execution paths, lowering the barrier for recipients
- **Interoperable**:
    - CWL is a declarative, language-agnostic standard (IETF RFC track) that defines workflows independently of any specific programming language or execution engine
    - Each workflow step specifies its own Docker container image, eliminating dependency conflicts between tools from different libraries. A single workflow can combine operations from FSL, AFNI, ANTs, FreeSurfer, MRtrix3, and other libraries without environment configuration
    - Tools from the same library can use different Docker image versions within the same workflow, supporting version-specific analysis requirements
    - BIDS integration connects the most widely adopted neuroimaging data standard directly to CWL workflow inputs, bridging data organization and analysis execution
    - Singularity container generation enables interoperability across computing environments with different security models
- **Reusable**:
    - Pinned Docker versions for temporal reproducibility; self-contained archive with all tool definitions, execution scripts, and metadata; no external resources required beyond input data
    - Custom workflow composition enables reuse of validated sub-pipelines across studies, promoting consistency within and across labs
    - RO-Crate metadata documents the full provenance chain, enabling others to understand, verify, and adapt workflows for their own research

### 1. Competitive Landscape

Competition feature analysis describe verbally

| Tool | Type | Status | Key Limitation | niBuild Advantage |
|------|------|--------|----------------|-------------------|
| Porcupine (van Mourik et al., 2018) | Visual builder → Nipype | Abandoned (2018) | Desktop app, proprietary .pork format, no validation | Web-based, CWL standard, type/format validation |
| GiraffeTools | Porcupine web successor | Non-functional | GitHub integration broken | Working web application |
| LONI Pipeline (Dinov et al., 2009) | Visual builder → grid | Active, proprietary | Requires LONI infrastructure, proprietary | Zero-installation, open-source, Docker-based |
| BioDepot-workflow-builder (Hung et al., 2019) | Docker workflow builder | Active | General biology, not neuroimaging-specific | 145 neuroimaging-specific tools, CWL export |
| SWANe (Genovese et al., 2024) | GUI epilepsy pipeline | Active, narrow | Epilepsy-specific, limited tool set | Multi-modal, extensible, multi-library |
| fMRIPrep (Esteban et al., 2019) | Fixed preprocessing pipeline | Active, widely used | No customization of pipeline steps | Visual customization, multi-library integration |
| NiWrap/Styx (Rupprecht et al., 2025) | Type-safe code wrappers | Active, 1,900+ tools | Code-first, no visual builder | Visual-first, beginner-friendly |
| Nipype (Gorgolewski et al., 2011) | Python framework | Active, mature | Programming required | Zero-code visual interface |

**Key comparison axes**: Modality coverage, library coverage, output format, containerization strategy, installation requirements, maintenance status, design-time validation, export packaging, execution engine compatibility, BIDS integration, workflow complexity features (scatter, conditionals, expressions), reusable sub-workflows

**Detailed Porcupine comparison** (most direct competitor): describe verbally

| Feature | Porcupine | niBuild |
|---------|-----------|---------|
| Output format | Nipype Python (requires Python environment) | CWL v1.2 (portable open standard, multi-engine) |
| Export packaging | Loose files or proprietary bundles | Workflow RO-Crate 1.0 with JSON-LD metadata |
| Containerization | Single monolithic container | Per-tool Docker containers with version pinning |
| Execution environments | Desktop only | Docker, Singularity/Apptainer (HPC), direct cwltool |
| Design-time validation | Explicitly lacked validation (van Mourik et al., 2018) | Type compatibility + file format validation (11 neuroimaging format categories) |
| Data standard integration | None | Client-side BIDS parsing with subject/session selection |
| Live code preview | Nipype Python in real-time panel | CWL + job YAML with syntax highlighting |
| Scatter/batch | Iterator via Nipype MapNode | Native CWL ScatterFeatureRequirement with BFS propagation |
| Reusable sub-workflows | Not supported | Custom workflow composition with expansion at export |
| Installation | Desktop application | Zero-installation web app (GitHub Pages) |
| Maintenance | Abandoned (2018) | Active development (2026) |

### 2. Limitations and Future Work

- **Export-only architecture**: niBuild generates and exports workflows but does not execute them. Users must run exported CWL files using cwltool, the included Dockerfile, or the Singularity recipe. Integrated execution would require server-side compute infrastructure.
- **Browser-local persistence**: Custom workflows and workspace state are stored in browser localStorage, which limits portability across devices and has a ~5MB capacity ceiling. URL-encoded workflow sharing and GitHub Gist integration are planned to address cross-device access.
- **Analytical stage-level adjacency guidance**: The current validation system checks type and file format compatibility at the I/O mapping level. A complementary layer providing analytical sequencing guidance — warning when tool connections violate canonical pipeline ordering (e.g., statistical analysis before motion correction) — would further support non-expert users. This requires a stage-level abstraction (mapping tools to analytical stages rather than validating individual tool-to-tool pairs) to handle the cross-modality and multi-purpose nature of neuroimaging utilities. This is planned for future development.
- **Automated multiverse analysis**: Systematic parameter sweep generation to directly address the "forking paths" problem (Botvinik-Nezer et al., 2020) is planned for future development. The existing scatter infrastructure provides the foundation for this extension.
- **Template workflows**: Pre-built, customizable templates for common analysis patterns (minimal fMRI preprocessing, VBM, diffusion preprocessing, cortical thickness) would further lower the barrier for non-technical users and are planned as a near-term addition.

### Conclusion

- niBuild addresses the neuroimaging reproducibility crisis at multiple levels: computational (Docker/Singularity containers), temporal (version pinning), cross-lab (CWL standard, BIDS integration), and historical (RO-Crate bundles)
- By providing a visual, zero-installation interface with design-time validation, niBuild makes neuroimaging workflow construction accessible to researchers of all programming levels
- The combination of CWL export, per-tool containerization, Workflow RO-Crate packaging, and BIDS integration represents the most FAIR-aligned neuroimaging workflow tool currently available
- Open-source and extensible design invites community contribution and continued development