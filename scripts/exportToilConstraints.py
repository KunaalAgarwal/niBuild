#!/usr/bin/env python3
"""
Write public/scripts/toil-constraints.txt: the version of every Python package
that the exported run_workflow.sh installs Toil with.

Toil fixes its CWL engine (cwltool) at one release, but that engine only asks
for "cwl-utils at least 0.44", and cwl-utils is what decides the file names of
the tool images. Without this file a later cwl-utils could change those names
under an exported workflow. run_workflow.sh therefore installs with

    uv pip install --constraints toil-constraints.txt "toil[cwl]==<release>"

Run it from the repository root after changing TESTED_TOIL_VERSION or
MANAGED_PYTHON_VERSION in src/utils/workflowTemplates.js:

    python3 scripts/exportToilConstraints.py

That makes a new, empty environment with uv on the managed Python version,
installs the Toil release into it from PyPI, and writes down what was
installed. It needs uv (https://docs.astral.sh/uv/) and internet access.
--uv PATH names the uv to use.

    python3 scripts/exportToilConstraints.py --from-installed

writes the file from the packages that are installed beside Toil in the Python
that runs this script, without installing anything. Use it only when the first
form is not possible: those packages were chosen for that Python, at whatever
time they were installed, and the file says so in its first lines. A package
that the system's package manager installed is left out (its version was not
chosen for Toil), and the versions are checked against what each package asks
for on the managed Python version.
"""

import argparse
import datetime
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "scripts" / "toil-constraints.txt"
TEMPLATES = ROOT / "src" / "utils" / "workflowTemplates.js"


def constant(name: str) -> str:
    """The value of a string constant exported by workflowTemplates.js."""
    match = re.search(rf"^export const {name} = '([^']+)';$", TEMPLATES.read_text(), re.MULTILINE)
    if not match:
        sys.exit(f"{name} was not found in {TEMPLATES}")
    return match.group(1)


def canonical(name: str) -> str:
    """A project name as package indexes compare it: 'Ruamel.YAML' is 'ruamel-yaml'."""
    return re.sub(r"[-_.]+", "-", name).lower()


def run(command: list[str], capture: bool = False) -> str:
    print("+ " + " ".join(command), file=sys.stderr)
    result = subprocess.run(command, check=False, text=True, stdout=subprocess.PIPE if capture else None)
    if result.returncode != 0:
        sys.exit(f"The command failed with status {result.returncode}: {' '.join(command)}")
    return result.stdout or ""


def clean_install(uv: str, python_version: str, toil_version: str) -> tuple[dict[str, str], str]:
    """Install the Toil release into a new environment and return ({project: version}, how it was read)."""
    with tempfile.TemporaryDirectory(prefix="nibuild-constraints-") as folder:
        environment = Path(folder) / "env"
        python = environment / "bin" / "python"
        run([uv, "venv", "--python", python_version, str(environment)])
        run([uv, "pip", "install", "--python", str(python), f"toil[cwl]=={toil_version}"])
        frozen = run([uv, "pip", "freeze", "--python", str(python)], capture=True)
        found = run([str(python), "-c", "import platform; print(platform.python_version())"], capture=True).strip()
    versions = {}
    for line in frozen.splitlines():
        match = re.fullmatch(r"([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+)", line.strip())
        if not match:
            if line.strip():
                sys.exit(f"A line of the package list is not a pinned version: {line!r}")
            continue
        versions[match.group(1)] = match.group(2)
    return versions, f"a new environment on Python {found}, installed from PyPI with uv"


def installed_closure(python_version: str, toil_version: str) -> tuple[dict[str, str], str, list[str]]:
    """
    The packages that toil[cwl] needs, as they are installed in this Python.
    Returns ({project: version}, how it was read, notes on what was left out).
    """
    from packaging.markers import default_environment
    from packaging.requirements import Requirement
    from packaging.version import Version

    try:
        installed = metadata.version("toil")
    except metadata.PackageNotFoundError:
        sys.exit("Toil is not installed in the Python that runs this script.")
    if installed != toil_version:
        sys.exit(f"This Python has Toil {installed}; the file has to be written for Toil {toil_version}.")

    # What a requirement's markers are read for: this Python, and the managed one.
    # A package that either needs is kept; one more line in the file does no harm.
    here = default_environment()
    target = {**here, "python_version": python_version, "python_full_version": f"{python_version}.0"}

    versions: dict[str, str] = {}
    notes: set[str] = set()
    asked: list[tuple[str, Requirement]] = []  # what each package asks for on the managed Python
    todo = [("toil", frozenset({"cwl"}))]
    seen = set()
    while todo:
        name, extras = todo.pop()
        if (canonical(name), extras) in seen:
            continue
        seen.add((canonical(name), extras))
        try:
            distribution = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            notes.add(f"{canonical(name)}: not installed here, so not in the file")
            continue
        project = distribution.metadata["Name"]
        if distribution.read_text("WHEEL") is None:
            # Not installed from a wheel: it came with the system, in a version nobody chose for Toil.
            notes.add(f"{project} {distribution.version}: installed by the system here, so not in the file")
        else:
            versions[project] = distribution.version
        for text in distribution.requires or []:
            requirement = Requirement(text)
            applies = [
                requirement.marker is None
                or any(requirement.marker.evaluate({**environment, "extra": extra}) for extra in ("", *extras))
                for environment in (here, target)
            ]
            if any(applies):
                todo.append((requirement.name, frozenset(requirement.extras)))
            if applies[1]:
                asked.append((project, requirement))

    # A version chosen for this Python must still be one that every package accepts on the managed one.
    pinned = {canonical(name): version for name, version in versions.items()}
    conflicts = [
        f"{project} asks for {requirement}, and the file would pin {pinned[canonical(requirement.name)]}"
        for project, requirement in asked
        if canonical(requirement.name) in pinned
        and not requirement.specifier.contains(Version(pinned[canonical(requirement.name)]), prereleases=True)
    ]
    if conflicts:
        sys.exit("These versions do not fit Python " + python_version + ":\n  " + "\n  ".join(sorted(set(conflicts))))
    how = (
        f"the packages installed beside Toil in Python {platform.python_version()} "
        "(--from-installed: not a new environment)"
    )
    return versions, how, sorted(notes)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("--from-installed", action="store_true", help="read the packages installed in this Python")
    parser.add_argument("--uv", default="uv", help="the uv program to make the new environment with")
    arguments = parser.parse_args()

    toil_version = constant("TESTED_TOIL_VERSION")
    cwltool_version = constant("TOIL_PINNED_CWLTOOL")
    python_version = constant("MANAGED_PYTHON_VERSION")

    notes: list[str] = []
    if arguments.from_installed:
        versions, how, notes = installed_closure(python_version, toil_version)
    else:
        if not shutil.which(arguments.uv):
            sys.exit(f"{arguments.uv} was not found. Install uv, name one with --uv, or use --from-installed.")
        versions, how = clean_install(arguments.uv, python_version, toil_version)

    by_name = {canonical(name): (name, version) for name, version in versions.items()}
    for name, expected in (("toil", toil_version), ("cwltool", cwltool_version)):
        found = by_name.get(name, (name, None))[1]
        if found != expected:
            sys.exit(f"Expected {name} {expected} and found {found}. Check the constants in {TEMPLATES}.")

    lines = [
        "# The version of every Python package that run_workflow.sh installs Toil with:",
        f'#   uv pip install --constraints toil-constraints.txt "toil[cwl]=={toil_version}"',
        "# Written by scripts/exportToilConstraints.py of niBuild. Do not edit it by hand.",
        f"#   for:        Toil {toil_version} on Python {python_version}",
        f"#   read from:  {how}",
        f"#   written:    {datetime.date.today().isoformat()}",
    ]
    lines += [f"{name}=={version}" for name, version in sorted(by_name.values(), key=lambda item: canonical(item[0]))]
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("\n".join(lines) + "\n")
    print(f"Wrote {len(by_name)} versions to {OUTPUT}")
    for note in notes:
        print(f"Left out: {note}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
