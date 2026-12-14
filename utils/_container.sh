#!/usr/bin/env bash
# Container engine for the CWL test scripts. Sourced by the _common.sh files, after
# ROOT_DIR, SCRIPT_DIR and CWLTOOL_ARGS are set.
#
#   CONTAINER_ENGINE=docker        (default) docker run, and cwltool with Docker
#   CONTAINER_ENGINE=singularity   singularity run, and cwltool --singularity
#
# Singularity (Apptainer works under that name) reads the same image names as Docker.
# Each image is kept as one .sif file in CWL_SINGULARITY_CACHE, under the file name
# cwltool gives it, so the helper commands below and cwltool share that file.

CONTAINER_ENGINE="${CONTAINER_ENGINE:-docker}"
[[ "$CONTAINER_ENGINE" == apptainer ]] && CONTAINER_ENGINE=singularity

case "$CONTAINER_ENGINE" in
  docker) ;;
  singularity)
    CWL_SINGULARITY_CACHE="${CWL_SINGULARITY_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/nibuild/singularity_images}"
    export CWL_SINGULARITY_CACHE
    mkdir -p "$CWL_SINGULARITY_CACHE"
    CWLTOOL_ARGS+=(--singularity)
    ;;
  *)
    echo "ERROR: CONTAINER_ENGINE must be docker or singularity, not '${CONTAINER_ENGINE}'" >&2
    exit 1
    ;;
esac

# Path of the .sif file for an image name, downloaded on first use.
# The file name is cwltool's (cwl-utils): "_" becomes "___" and "/" becomes "_s_".
sif_image() {
  local image="$1" name file
  name="${image//_/___}"
  name="${name//\//_s_}"
  file="${CWL_SINGULARITY_CACHE}/${name}.sif"
  if [[ ! -f "$file" ]]; then
    echo "Fetching docker://${image} into ${CWL_SINGULARITY_CACHE}" >&2
    if ! singularity pull "${file}.partial" "docker://${image}" >&2; then
      rm -f "${file}.partial"
      echo "ERROR: could not fetch docker://${image}" >&2
      return 1
    fi
    mv "${file}.partial" "$file"
  fi
  echo "$file"
}

# container_run IMAGE COMMAND [ARG...]
# Runs a command in an image with the repository and the test folder mounted at their
# own paths, starting in the repository root.
container_run() {
  local image="$1"; shift
  if [[ "$CONTAINER_ENGINE" == singularity ]]; then
    local sif
    sif="$(sif_image "$image")" || return 1
    # "run" starts the image's entry point as "docker run" does. --contain and --cleanenv
    # keep the caller's home folder and environment out, as Docker does; /tmp is the host's.
    singularity --quiet run --contain --cleanenv --no-eval \
      --bind /tmp --bind "$ROOT_DIR" --bind "$SCRIPT_DIR" \
      --pwd "$ROOT_DIR" "$sif" "$@"
  elif [[ -n "${DOCKER_PLATFORM:-}" ]]; then
    docker run --rm --platform "$DOCKER_PLATFORM" \
      -v "$ROOT_DIR":"$ROOT_DIR" -v "$SCRIPT_DIR":"$SCRIPT_DIR" \
      -w "$ROOT_DIR" "$image" "$@"
  else
    docker run --rm \
      -v "$ROOT_DIR":"$ROOT_DIR" -v "$SCRIPT_DIR":"$SCRIPT_DIR" \
      -w "$ROOT_DIR" "$image" "$@"
  fi
}

# container_exec IMAGE PROGRAM [ARG...]
# Runs a program of an image in place of the image's entry point, with the mounts of
# container_run. For the images that start their own program (fmriprep, mriqc,
# fmripost-aroma): container_run would hand PROGRAM to that program as an argument.
container_exec() {
  local image="$1" program="$2"; shift 2
  if [[ "$CONTAINER_ENGINE" == singularity ]]; then
    local sif
    sif="$(sif_image "$image")" || return 1
    singularity --quiet exec --contain --cleanenv --no-eval \
      --bind /tmp --bind "$ROOT_DIR" --bind "$SCRIPT_DIR" \
      --pwd "$ROOT_DIR" "$sif" "$program" "$@"
  elif [[ -n "${DOCKER_PLATFORM:-}" ]]; then
    # The caller's user, so that files written into the mounts belong to the caller.
    docker run --rm --platform "$DOCKER_PLATFORM" --user "$(id -u):$(id -g)" \
      --entrypoint "$program" \
      -v "$ROOT_DIR":"$ROOT_DIR" -v "$SCRIPT_DIR":"$SCRIPT_DIR" \
      -w "$ROOT_DIR" "$image" "$@"
  else
    docker run --rm --user "$(id -u):$(id -g)" \
      --entrypoint "$program" \
      -v "$ROOT_DIR":"$ROOT_DIR" -v "$SCRIPT_DIR":"$SCRIPT_DIR" \
      -w "$ROOT_DIR" "$image" "$@"
  fi
}
