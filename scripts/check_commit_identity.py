"""Check PR identities without logging addresses or other contributor text."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

SHA = re.compile(r"[a-f0-9]{40}")
EMAIL = re.compile(r"[\w.%+!#$&*'/=?^\x60{|}~-]+@([\w-]+(?:\.[\w-]+)*)", re.ASCII)
COAUTHOR = re.compile(
    r"^[ \t]*co-authored-by[ \t]*:[ \t]*([^\r\n]*)", re.IGNORECASE | re.MULTILINE
)
TRAILER_ADDRESS = re.compile(r"[^<>]+<([^<>\s]+)>")
LOCAL_SUFFIXES = set(
    "local localhost localdomain lan internal home test invalid example".split()
)


def local_domain(domain):
    domain = domain.casefold()
    return (
        "." not in domain
        or domain.rsplit(".", 1)[-1] in LOCAL_SUFFIXES
        or domain.endswith(".home.arpa")
        or re.fullmatch(r"[0-9.]+", domain) is not None
    )


def local_email(address):
    match = EMAIL.fullmatch(address)
    return match is None or local_domain(match[1])


def text_problems(text):
    for trailer in COAUTHOR.findall(text):
        match = TRAILER_ADDRESS.fullmatch(trailer.strip())
        if match is None or local_email(match[1]):
            yield "invalid or local co-author identity"
            break
    for match in EMAIL.finditer(text):
        domain = match[1]
        # Bare one-label strings also match npm tags such as package@test.
        angle_bracketed = (
            text[match.start() - 1 : match.start()] == "<"
            and text[match.end() : match.end() + 1] == ">"
        )
        if ("." in domain or angle_bracketed) and local_domain(domain):
            yield "local email in text"
            break


def git(*args):
    return subprocess.check_output(
        ["git", *args], stderr=subprocess.DEVNULL, encoding="utf-8", errors="replace"
    )


def commit_problems(pr):
    base, head = (pr[side]["sha"] for side in ("base", "head"))
    if not all(SHA.fullmatch(revision) for revision in (base, head)):
        raise ValueError("Missing PR revision")
    # Check the actual PR merge, including the ordering of its two parents.
    if git("rev-list", "--parents", "-1", "HEAD").split()[1:] != [base, head]:
        raise ValueError("PR checkout does not match the event")
    # Include all commits introduced by the PR, even those behind a merge,
    # while ignoring the destination's existing history and GitHub's test merge.
    fields = git(
        "log", "-z", "--format=%H%x00%ae%x00%ce%x00%B", f"{base}..{head}"
    ).split("\0")
    if fields[-1] or (len(fields) - 1) % 4:
        raise ValueError("Unexpected Git log format")
    records = iter(fields[:-1])
    for sha, author, committer, message in zip(
        records, records, records, records, strict=True
    ):
        if local_email(author):
            yield f"{sha[:12]}: local author identity"
        if local_email(committer):
            yield f"{sha[:12]}: local committer identity"
        for problem in text_problems(message):
            yield f"{sha[:12]}: {problem}"


def main():
    try:
        pr = json.loads(
            Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8")
        )["pull_request"]
        problems = [
            f"PR description: {issue}" for issue in text_problems(pr.get("body") or "")
        ]
        if sys.argv[1:] != ["--body-only"]:
            problems.extend(commit_problems(pr))
    except (OSError, KeyError, TypeError, ValueError, subprocess.CalledProcessError):
        print(
            "Commit identity check could not verify the pull request.", file=sys.stderr
        )
        return 1
    for issue in problems:
        print(issue, file=sys.stderr)
    return int(bool(problems))


if __name__ == "__main__":
    raise SystemExit(main())
