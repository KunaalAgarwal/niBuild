#!/usr/bin/env bash
# Shared infrastructure for Connectome Workbench CWL test scripts.
# Source this file at the top of every test_*.sh script.

# Chain to the structural MRI common infrastructure
source "$(cd "$(dirname "${BASH_SOURCE[1]:-${BASH_SOURCE[0]}}")"/../structural_mri_tests && pwd)/_common.sh"

# Docker image
WB_IMAGE="${WB_DOCKER_IMAGE:-khanlab/connectome-workbench:latest}"

docker_wb() {
  _docker_run "$WB_IMAGE" "$@"
}

# ── Synthetic data generation ──────────────────────────────────

prepare_wb_data() {
  local wb_data="${DERIVED_DIR}"
  local sphere_l="${wb_data}/sphere.L.surf.gii"
  local sphere_r="${wb_data}/sphere.R.surf.gii"
  local metric_l="${wb_data}/random_metric.L.func.gii"
  local label_vol="${wb_data}/label_vol.nii.gz"
  local tiny_vol="${wb_data}/tiny_vol.nii.gz"

  # Create sphere surface (642 vertices = icosahedron subdivision 3)
  if [[ ! -f "$sphere_l" ]]; then
    echo "Creating synthetic sphere surface..."
    docker_wb wb_command -surface-create-sphere 642 "$sphere_l"
  fi

  # Copy for right hemisphere
  if [[ ! -f "$sphere_r" ]]; then
    cp "$sphere_l" "$sphere_r"
  fi

  # Create random metric file using Python + nibabel
  if [[ ! -f "$metric_l" ]]; then
    echo "Creating synthetic metric file..."
    python3 - "$metric_l" <<'PY'
import sys
import numpy as np
try:
    import nibabel as nib
    coords = np.zeros((642, 3), dtype=np.float32)
    data = np.random.rand(642).astype(np.float32)
    darray = nib.gifti.GiftiDataArray(data, intent='NIFTI_INTENT_SHAPE',
                                       datatype='NIFTI_TYPE_FLOAT32')
    gii = nib.gifti.GiftiImage(darrays=[darray])
    nib.save(gii, sys.argv[1])
    print("  Created metric file with 642 vertices")
except ImportError:
    # Fallback: create metric via wb_command
    print("  nibabel not available; will create metric via wb_command")
    sys.exit(1)
PY
    if [[ $? -ne 0 ]]; then
      # Fallback: create a metric from the sphere using wb_command
      docker_wb wb_command -surface-coordinates-to-metric "$sphere_l" "$metric_l"
    fi
  fi

  # Create tiny NIfTI volume (10x10x10) for CIFTI volume operations
  if [[ ! -f "$tiny_vol" ]]; then
    echo "Creating tiny NIfTI volume..."
    python3 - "$tiny_vol" <<'PY'
import sys
import numpy as np
try:
    import nibabel as nib
    data = np.random.rand(10, 10, 10, 3).astype(np.float32)
    affine = np.eye(4) * 2.0
    affine[3, 3] = 1.0
    img = nib.Nifti1Image(data, affine)
    nib.save(img, sys.argv[1])
    print("  Created 10x10x10x3 volume")
except ImportError:
    print("  nibabel not available")
    sys.exit(1)
PY
  fi

  # Create label volume (integer labels for CIFTI structure identification)
  if [[ ! -f "$label_vol" ]]; then
    echo "Creating label volume..."
    python3 - "$label_vol" <<'PY'
import sys
import numpy as np
try:
    import nibabel as nib
    # Label volume: all voxels labeled as CIFTI_STRUCTURE_OTHER (value 1)
    data = np.ones((10, 10, 10), dtype=np.int16)
    affine = np.eye(4) * 2.0
    affine[3, 3] = 1.0
    img = nib.Nifti1Image(data, affine)
    # Set intent code to LABEL (1002) so wb_command recognizes it
    img.header['intent_code'] = 1002
    nib.save(img, sys.argv[1])
    print("  Created 10x10x10 label volume (intent=LABEL)")
except ImportError:
    print("  nibabel not available")
    sys.exit(1)
PY
  fi

  # Create multi-timepoint metric (3 columns) for dense timeseries
  local ts_metric="${wb_data}/timeseries.L.func.gii"
  if [[ ! -f "$ts_metric" ]]; then
    echo "Creating timeseries metric file..."
    python3 - "$ts_metric" <<'PY'
import sys
import numpy as np
try:
    import nibabel as nib
    darrays = []
    for i in range(3):
        data = np.random.rand(642).astype(np.float32)
        da = nib.gifti.GiftiDataArray(data, intent='NIFTI_INTENT_TIME_SERIES',
                                       datatype='NIFTI_TYPE_FLOAT32')
        darrays.append(da)
    gii = nib.gifti.GiftiImage(darrays=darrays)
    nib.save(gii, sys.argv[1])
    print("  Created timeseries metric with 642 vertices x 3 timepoints")
except ImportError:
    print("  nibabel not available")
    sys.exit(1)
PY
  fi

  # Create right-hemisphere metric file (different random data)
  local metric_r="${wb_data}/random_metric.R.func.gii"
  if [[ ! -f "$metric_r" ]]; then
    echo "Creating right-hemisphere metric file..."
    python3 - "$metric_r" <<'PY'
import sys
import numpy as np
try:
    import nibabel as nib
    rng = np.random.default_rng(seed=99)
    data = rng.random(642).astype(np.float32)
    darray = nib.gifti.GiftiDataArray(data, intent='NIFTI_INTENT_SHAPE',
                                       datatype='NIFTI_TYPE_FLOAT32')
    gii = nib.gifti.GiftiImage(darrays=[darray])
    nib.save(gii, sys.argv[1])
    print("  Created right-hemisphere metric file with 642 vertices")
except ImportError:
    print("  nibabel not available")
    sys.exit(1)
PY
    if [[ $? -ne 0 ]]; then
      docker_wb wb_command -surface-coordinates-to-metric "$sphere_r" "$metric_r"
    fi
  fi

  # Create right-hemisphere timeseries metric (3 columns, different random data)
  local ts_metric_r="${wb_data}/timeseries.R.func.gii"
  if [[ ! -f "$ts_metric_r" ]]; then
    echo "Creating right-hemisphere timeseries metric file..."
    python3 - "$ts_metric_r" <<'PY'
import sys
import numpy as np
try:
    import nibabel as nib
    rng = np.random.default_rng(seed=77)
    darrays = []
    for i in range(3):
        data = rng.random(642).astype(np.float32)
        da = nib.gifti.GiftiDataArray(data, intent='NIFTI_INTENT_TIME_SERIES',
                                       datatype='NIFTI_TYPE_FLOAT32')
        darrays.append(da)
    gii = nib.gifti.GiftiImage(darrays=darrays)
    nib.save(gii, sys.argv[1])
    print("  Created right-hemisphere timeseries metric with 642 vertices x 3 timepoints")
except ImportError:
    print("  nibabel not available")
    sys.exit(1)
PY
  fi

  # Export paths
  WB_SPHERE_L="$sphere_l"
  WB_SPHERE_R="$sphere_r"
  WB_METRIC_L="$metric_l"
  WB_METRIC_R="$metric_r"
  WB_TS_METRIC_L="$ts_metric"
  WB_TS_METRIC_R="$ts_metric_r"
  WB_TINY_VOL="$tiny_vol"
  WB_LABEL_VOL="$label_vol"
}

# ── Surface and metric data for the single-command tests ───────
# Built from the 642-vertex sphere of prepare_wb_data with wb_command itself, so
# every file has a known shape and the tests can compare tool output against it.

prepare_wb_surface_data() {
  prepare_wb_data
  local d="${DERIVED_DIR}"

  WB_SPHERE_162="${d}/sphere_162.L.surf.gii"            # coarser sphere, 162 vertices
  WB_COORDS_L="${d}/coords.L.func.gii"                  # columns x, y, z of the 642 sphere
  WB_COORDS_162="${d}/coords_162.L.func.gii"            # columns x, y, z of the 162 sphere
  WB_VERTEX_AREAS_L="${d}/vertex_areas.L.shape.gii"
  WB_VERTEX_AREAS_162="${d}/vertex_areas_162.L.shape.gii"
  WB_AFFINE_SHIFT="${d}/affine_shift9.txt"              # moves a surface by (9, 9, 9) mm
  WB_AFFINE_KNOWN="${d}/affine_known.txt"               # scale 1.1 plus a shift
  WB_AFFINE_FLIRT_Y4="${d}/affine_flirt_y4.txt"         # FLIRT-style matrix: 4 mm along y
  WB_SPHERE_MOVED="${d}/sphere_moved.L.surf.gii"        # the 642 sphere after WB_AFFINE_KNOWN
  WB_COORDS_MOVED="${d}/coords_moved.L.func.gii"        # its x, y, z: column means 5, 3, -2
  WB_SPHERE_IN_VOL="${d}/sphere_r6_in_vol.L.surf.gii"   # radius 6 mm, centred in tiny_vol
  WB_SPHERE_INNER="${d}/sphere_r4_in_vol.L.surf.gii"    # radius 4 mm, same centre
  WB_SPHERE_OUTER="${d}/sphere_r7_in_vol.L.surf.gii"    # radius 7 mm, same centre
  WB_COORDS_IN_VOL="${d}/coords_r6_in_vol.L.func.gii"   # columns x, y, z of WB_SPHERE_IN_VOL
  WB_ROI_UPPER="${d}/roi_upper.L.func.gii"              # 1 where z > 0
  WB_ROI_CAP="${d}/roi_cap.L.func.gii"                  # 1 where z > 90 (a cap at the pole)
  WB_ROI_HOLE="${d}/roi_upper_hole.L.func.gii"          # z > 0 without the cap
  WB_ROI_ISLAND="${d}/roi_band_island.L.func.gii"       # band 0 < z < 60 plus the cap
  WB_METRIC_CAP_ZERO="${d}/metric_cap_zero.L.func.gii"  # random metric, zero inside the cap
  WB_XCOORD_VOL="${d}/xcoord_vol.nii.gz"                # tiny_vol grid, value = x in mm
  WB_ROI_VOL="${d}/roi_vol.nii.gz"                      # tiny_vol grid, all ones
  WB_STRUCT_LABEL_VOL="${d}/structure_label_vol.nii.gz" # tiny_vol grid, every voxel labelled OTHER

  if [[ ! -f "$WB_SPHERE_162" ]]; then
    echo "Creating the surface and metric test data..."
    docker_wb wb_command -surface-create-sphere 162 "$WB_SPHERE_162"
  fi
  [[ -f "$WB_COORDS_L" ]] || docker_wb wb_command -surface-coordinates-to-metric "$WB_SPHERE_L" "$WB_COORDS_L"
  [[ -f "$WB_COORDS_162" ]] || docker_wb wb_command -surface-coordinates-to-metric "$WB_SPHERE_162" "$WB_COORDS_162"
  [[ -f "$WB_VERTEX_AREAS_L" ]] || docker_wb wb_command -surface-vertex-areas "$WB_SPHERE_L" "$WB_VERTEX_AREAS_L"
  [[ -f "$WB_VERTEX_AREAS_162" ]] || docker_wb wb_command -surface-vertex-areas "$WB_SPHERE_162" "$WB_VERTEX_AREAS_162"

  if [[ ! -f "$WB_AFFINE_SHIFT" ]]; then
    printf '1 0 0 9\n0 1 0 9\n0 0 1 9\n0 0 0 1\n' > "$WB_AFFINE_SHIFT"
  fi
  if [[ ! -f "$WB_AFFINE_KNOWN" ]]; then
    printf '1.1 0 0 5\n0 1.1 0 3\n0 0 1.1 -2\n0 0 0 1\n' > "$WB_AFFINE_KNOWN"
  fi
  if [[ ! -f "$WB_AFFINE_FLIRT_Y4" ]]; then
    printf '1 0 0 0\n0 1 0 4\n0 0 1 0\n0 0 0 1\n' > "$WB_AFFINE_FLIRT_Y4"
  fi
  [[ -f "$WB_SPHERE_MOVED" ]] \
    || docker_wb wb_command -surface-apply-affine "$WB_SPHERE_L" "$WB_AFFINE_KNOWN" "$WB_SPHERE_MOVED"
  [[ -f "$WB_COORDS_MOVED" ]] \
    || docker_wb wb_command -surface-coordinates-to-metric "$WB_SPHERE_MOVED" "$WB_COORDS_MOVED"

  # Small spheres that sit inside tiny_vol (voxel centres from 0 to 18 mm)
  local radius target
  for radius in 6 4 7; do
    case "$radius" in
      6) target="$WB_SPHERE_IN_VOL" ;;
      4) target="$WB_SPHERE_INNER" ;;
      7) target="$WB_SPHERE_OUTER" ;;
    esac
    if [[ ! -f "$target" ]]; then
      docker_wb wb_command -surface-modify-sphere "$WB_SPHERE_L" "$radius" "${d}/sphere_r${radius}_tmp.surf.gii"
      docker_wb wb_command -surface-apply-affine "${d}/sphere_r${radius}_tmp.surf.gii" "$WB_AFFINE_SHIFT" "$target"
      rm -f "${d}/sphere_r${radius}_tmp.surf.gii"
    fi
  done
  [[ -f "$WB_COORDS_IN_VOL" ]] \
    || docker_wb wb_command -surface-coordinates-to-metric "$WB_SPHERE_IN_VOL" "$WB_COORDS_IN_VOL"

  # Regions on the 642 sphere, from the z coordinate (column 3)
  [[ -f "$WB_ROI_UPPER" ]] \
    || docker_wb wb_command -metric-math 'z > 0' "$WB_ROI_UPPER" -var z "$WB_COORDS_L" -column 3
  [[ -f "$WB_ROI_CAP" ]] \
    || docker_wb wb_command -metric-math 'z > 90' "$WB_ROI_CAP" -var z "$WB_COORDS_L" -column 3
  [[ -f "$WB_ROI_HOLE" ]] \
    || docker_wb wb_command -metric-math '(z > 0) && (z <= 90)' "$WB_ROI_HOLE" -var z "$WB_COORDS_L" -column 3
  [[ -f "$WB_ROI_ISLAND" ]] \
    || docker_wb wb_command -metric-math '((z > 0) && (z < 60)) || (z > 90)' "$WB_ROI_ISLAND" \
         -var z "$WB_COORDS_L" -column 3
  [[ -f "$WB_METRIC_CAP_ZERO" ]] \
    || docker_wb wb_command -metric-math '(x + 1) * (z <= 90)' "$WB_METRIC_CAP_ZERO" \
         -var x "$WB_METRIC_L" -var z "$WB_COORDS_L" -column 3

  # A volume on the tiny_vol grid whose value is the x coordinate in mm. Written
  # with the standard library alone (a NIfTI-1 header plus float32 data).
  if [[ ! -f "$WB_XCOORD_VOL" ]]; then
    python3 - "$WB_XCOORD_VOL" <<'PY'
import gzip
import struct
import sys

n = 10
hdr = bytearray(348)
struct.pack_into('<i', hdr, 0, 348)                        # sizeof_hdr
struct.pack_into('<8h', hdr, 40, 3, n, n, n, 1, 1, 1, 1)   # dim
struct.pack_into('<h', hdr, 70, 16)                        # datatype: float32
struct.pack_into('<h', hdr, 72, 32)                        # bitpix
struct.pack_into('<8f', hdr, 76, 1, 2, 2, 2, 1, 1, 1, 1)   # pixdim: 2 mm voxels
struct.pack_into('<f', hdr, 108, 352)                      # vox_offset
struct.pack_into('<f', hdr, 112, 1)                        # scl_slope
struct.pack_into('<h', hdr, 254, 2)                        # sform_code
struct.pack_into('<4f', hdr, 280, 2, 0, 0, 0)              # srow_x
struct.pack_into('<4f', hdr, 296, 0, 2, 0, 0)              # srow_y
struct.pack_into('<4f', hdr, 312, 0, 0, 2, 0)              # srow_z
hdr[344:348] = b'n+1\0'
values = [2.0 * i for k in range(n) for j in range(n) for i in range(n)]   # x runs fastest
with gzip.open(sys.argv[1], 'wb') as f:
    f.write(bytes(hdr) + b'\0\0\0\0' + struct.pack('<%df' % len(values), *values))
print("  Created 10x10x10 volume holding the x coordinate in mm")
PY
  fi
  [[ -f "$WB_ROI_VOL" ]] \
    || docker_wb wb_command -volume-math 'x * 0 + 1' "$WB_ROI_VOL" -var x "$WB_TINY_VOL" -subvolume 1

  # The label volume of prepare_wb_data has no label table; CIFTI creation needs one
  # that names a CIFTI structure.
  if [[ ! -f "$WB_STRUCT_LABEL_VOL" ]]; then
    printf 'OTHER\n1 255 0 0 255\n' > "${d}/structure_labels.txt"
    docker_wb wb_command -volume-label-import "$WB_LABEL_VOL" "${d}/structure_labels.txt" "$WB_STRUCT_LABEL_VOL"
  fi
}

# ── Numbers from wb_command output ──────────────────────────────
# (check_range and check_equal, which compare them, come from the structural helpers)

# First number printed by a wb_command statistics call (it prints one line per column).
wb_stat() {
  { docker_wb wb_command "$@" 2>&1 || true; } | { grep -E '^-?[0-9][0-9.eE+-]*$' || true; } | head -n 1
}

# Value of one field of wb_command -file-information, such as "Number of Vertices".
wb_info_field() {
  local file="$1" field="$2"
  { docker_wb wb_command -file-information "$file" 2>&1 || true; } \
    | { grep -F "${field}:" || true; } | head -n 1 | sed 's/^[^:]*:[[:space:]]*//'
}

# ── GIFTI / CIFTI verification helpers ──────────────────────────

verify_gifti() {
  local gii="$1"
  local bn
  bn="$(basename "$gii")"

  if [[ ! -f "$gii" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$gii" 2>/dev/null || stat -f%z "$gii" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"

  python3 - "$gii" <<'PY' || true
import sys
try:
    import nibabel as nib
    gii = nib.load(sys.argv[1])
    for i, da in enumerate(gii.darrays):
        print(f"  DataArray[{i}]: shape={da.data.shape} dtype={da.data.dtype}")
except ImportError:
    print("  WARN: nibabel not available, skipping GIFTI header check")
except Exception as e:
    print(f"  WARN: GIFTI header check failed: {e}")
PY
  return 0
}

verify_cifti() {
  local cii="$1"
  local bn
  bn="$(basename "$cii")"

  if [[ ! -f "$cii" ]]; then
    echo "  FAIL: MISSING: ${bn}"
    return 1
  fi
  local fsize
  fsize="$(stat --printf='%s' "$cii" 2>/dev/null || stat -f%z "$cii" 2>/dev/null || echo '?')"
  if [[ "$fsize" == "0" ]]; then
    echo "  FAIL: zero-byte: ${bn}"
    return 1
  fi
  echo "  FOUND: ${bn} (${fsize} bytes)"

  python3 - "$cii" <<'PY' || true
import sys
try:
    import nibabel as nib
    img = nib.load(sys.argv[1])
    print(f"  CIFTI shape: {img.shape}")
    print(f"  CIFTI dtype: {img.header.matrix.mapped_indices}")
except ImportError:
    print("  WARN: nibabel not available, skipping CIFTI header check")
except Exception as e:
    print(f"  WARN: CIFTI header check failed: {e}")
PY
  return 0
}
