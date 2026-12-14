#!/usr/bin/env python3
"""
Write the options of toil-cwl-runner to src/data/toilOptions.json.

The Execution tab lists them, so that a workflow author can pick any Toil
option by name and have it written into the exported run_workflow.sh.

Run it with the Python that has the Toil release named by TESTED_TOIL_VERSION
(src/utils/workflowTemplates.js) installed, from the repository root:

    python3 scripts/exportToilOptions.py

The options are read from the parser that toil-cwl-runner itself builds, so
the list always matches the installed release. Left out are the options that
Toil's own --help hides or shows without a description, and the ones in
OWNED_BY_THE_SCRIPTS.
"""

import argparse
import json
import re
import sys
from pathlib import Path

from configargparse import ArgParser
from toil.common import addOptions
from toil.version import baseVersion

OUTPUT = Path(__file__).resolve().parent.parent / "src" / "data" / "toilOptions.json"

# Options that run_workflow.sh sets itself. Writing them a second time would
# work against the script.
# (--workDir is not among them: the script only gives a default for it, which
# an option set in the Execution tab replaces. --outdir has no description in
# Toil, so it is not listed either way: the results folder has its own setting.)
OWNED_BY_THE_SCRIPTS = {
    "--help",
    "--version",
    "--jobstore",  # the script keeps the job store in the bundle folder and cleans it
    "--singularity",  # the tool images are fetched as Singularity files
    "--podman",
    "--no-container",
    "--user-space-docker-cmd",
    "--batchSystem",  # slurm, or single_machine when the script is run with --local
    "--restart",  # given when a failed run is continued, never on a first run
}

# One switch per log level, all of them covered by --logLevel.
LOG_LEVEL_SWITCH = re.compile(r"^--log(Critical|Error|Warning|Info|Debug|Trace|Off)$")

# Toil's group titles, shortened for a list heading.
GROUP_NAMES = {
    "options": "CWL runner",
    None: "General",
    "Logging Options": "Logging",
    "Toil core options": "Core",
    "Toil options for specifying the batch system": "Batch system",
    "Toil options for configuring storage": "Storage",
    "Toil options for autoscaling the cluster of worker nodes": "Autoscaling",
    "Toil options for cores/memory requirements": "Cores and memory",
    "Toil options for rescuing/killing/restarting jobs": "Retries and time limits",
    "Toil log management options": "Log management",
    "Toil miscellaneous options": "Miscellaneous",
    "Toil debug options": "Debugging",
    "Options for recording the Docker container identifier into a file.": "Container ID files",
    "Options for recording provenance information of the execution": "Provenance",
}

BOOLEAN_PARSERS = {"strtobool", "opt_strtobool", "parseBool"}
SWITCH_ACTIONS = {"_StoreTrueAction", "_StoreFalseAction", "_StoreConstAction"}


def long_flag(action: argparse.Action) -> str:
    """The name an option is listed under: its first long form."""
    return next(flag for flag in action.option_strings if flag.startswith("--"))


def is_boolean(action: argparse.Action) -> bool:
    return action.metavar == "BOOL" or getattr(action.type, "__name__", "") in BOOLEAN_PARSERS


def is_repeatable(action: argparse.Action) -> bool:
    """True for an option that adds to a list each time it is given: --setEnv A=1 --setEnv B=2."""
    return isinstance(action, argparse._AppendAction) or type(action).__name__ == "ExtendActionDict"


def distinct_choices(choices) -> list[str]:
    """Choices without the spellings that differ in letter case only (the first one stays)."""
    seen: set[str] = set()
    kept = []
    for choice in map(str, choices):
        if choice.lower() not in seen:
            seen.add(choice.lower())
            kept.append(choice)
    return kept


def describe(action: argparse.Action, group: str, help_text: str) -> dict:
    option = {"flag": long_flag(action), "group": group}
    if type(action).__name__ in SWITCH_ACTIONS:
        option["type"] = "switch"
    elif action.choices:
        option["type"] = "choice"
        option["choices"] = distinct_choices(action.choices)
    elif is_boolean(action):
        option["type"] = "choice"
        option["choices"] = ["True", "False"]
    else:
        option["type"] = "value"
        if isinstance(action.metavar, str):
            option["metavar"] = action.metavar
        if action.nargs == "+":
            # Takes several words: --preserve-environment VAR1 VAR2
            option["multiple"] = True
        if is_repeatable(action):
            option["repeatable"] = True
    option["help"] = help_text
    return option


def main() -> int:
    parser = ArgParser(allow_abbrev=False, prog="toil-cwl-runner")
    addOptions(parser, jobstore_as_flag=True, cwl=True)
    formatter = parser._get_formatter()

    options = []
    for group in parser._action_groups:
        for action in group._group_actions:
            if not action.option_strings or action.help in (None, argparse.SUPPRESS):
                continue
            flag = long_flag(action)
            if flag in OWNED_BY_THE_SCRIPTS or LOG_LEVEL_SWITCH.match(flag):
                continue
            if group.title not in GROUP_NAMES:
                print(f"No short name for the option group {group.title!r} ({flag}).", file=sys.stderr)
                return 1
            help_text = " ".join(formatter._expand_help(action).split())
            options.append(describe(action, GROUP_NAMES[group.title], help_text))

    OUTPUT.write_text(json.dumps({"toilVersion": baseVersion, "options": options}, indent=4) + "\n")
    print(f"Wrote {len(options)} options of Toil {baseVersion} to {OUTPUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
