#!/usr/bin/env python3
"""
Ask the installed CWL runner where it looks for the image file of a reference.
Used by image_checks.js, which compares the answers with the names that the
exported run_workflow.sh stores images under.

    python3 image_names.py CACHE_DIR REFERENCE=FILE_NAME [REFERENCE=FILE_NAME ...]

For each pair, an empty file FILE_NAME is made in CACHE_DIR (an empty folder)
and the runner's own function (cwltool's SingularityCommandLineJob.get_image)
is asked for the image of `dockerPull: REFERENCE`, with downloading turned off.
If FILE_NAME is the name the runner uses, it finds that file and nothing else
appears in the folder. A name of an older scheme is found too, but as a second
file under the current name.

The runner asks the `singularity` on PATH for its version to decide between
".sif" and ".img": the caller puts a stand-in there.

Prints one JSON object:
    { "cwltool": VERSION, "cwlUtils": VERSION, "javascriptImage": {...},
      "results": [{ "reference", "fileName", "found", "path", "files" }] }
Ends with status 3, and a line saying why, when cwltool is not installed for
the Python that runs this.
"""

import inspect
import json
import os
import re
import sys
from importlib import metadata
from pathlib import Path


def main() -> int:
    try:
        import cwl_utils.sandboxjs
        from cwltool.singularity import SingularityCommandLineJob
    except ImportError as error:
        print(f"cwltool is not installed for {sys.executable}: {error}")
        return 3

    cache = Path(sys.argv[1]).resolve()
    os.environ["CWL_SINGULARITY_CACHE"] = str(cache)
    os.environ.pop("CWL_SINGULARITY_IMAGES", None)
    os.environ.pop("SINGULARITY_PULLFOLDER", None)
    # The runner also searches the current folder.
    os.chdir(cache)

    results = []
    for pair in sys.argv[2:]:
        reference, _, file_name = pair.partition("=")
        for leftover in cache.iterdir():
            leftover.unlink()
        (cache / file_name).touch()
        requirement = {"dockerPull": reference}
        found = SingularityCommandLineJob.get_image(requirement, pull_image=False, tmp_outdir_prefix=str(cache))
        results.append(
            {
                "reference": reference,
                "fileName": file_name,
                "found": found,
                "path": requirement.get("dockerImageId"),
                "files": sorted(entry.name for entry in cache.iterdir()),
            }
        )

    # The image for JavaScript expressions is named in the code itself, with no function to ask.
    source = inspect.getsource(cwl_utils.sandboxjs)
    javascript = {
        "files": sorted(set(re.findall(r'"/?([A-Za-z0-9_.-]+\.sif)"', source))),
        "images": sorted(set(re.findall(r'nodeimg = "([^"]+)"', source))),
        "registryPrefixes": sorted(set(re.findall(r'nodeimg = f"docker://([^{"]*)\{nodeimg\}"', source))),
    }
    print(
        json.dumps(
            {
                "cwltool": metadata.version("cwltool"),
                "cwlUtils": metadata.version("cwl-utils"),
                "javascriptImage": javascript,
                "results": results,
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
