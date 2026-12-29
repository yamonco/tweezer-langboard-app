#!/usr/bin/env python3
"""The Langboard SDK artifacts Tweezer is built and checked against.

Langboard hands its SDK to every app as reviewed packages, so Tweezer takes them
as packages too and never keeps a hand-edited copy. The pins below are what the
production host builds with, with the digests its own `SHA256SUMS` records beside
them: the panel SDK and the host runtime from the vendor directory of LangBoard's
web UI repository (private), and the Python SDK from the single repository that
held everything before, at HOST_COMMIT (public). A file is downloaded once into
`dist/sdk/`, checked against its digest and reused from then on. A private
repository is read with the token of a signed-in `gh` — `GH_TOKEN=$(gh auth token)`
— through the GitHub API.

    python3 scripts/sdk_artifacts.py ensure          # download and verify what is missing
    python3 scripts/sdk_artifacts.py path panel      # print where a file sits

TWEEZER_SDK_DIR names a directory that already holds the files, for an offline run.
"""
from __future__ import annotations
import hashlib
import os
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
# LangBoard's web UI repository: the panel SDK and the host runtime it vendors, at the
# commit that last changed them. Its module digests are the ones production's
# /panel-sdk-resources.json reports for these versions.
WEB_UI = ("yamonco/langboard-web-ui", "84d1f7193f7b8e3d08ce7cfe844cab6fdce13649", "src/core/apps/vendor")
# The single repository LangBoard kept before it was split: the Python SDK its host vendored.
HOST_COMMIT = "ea2c75b5033736db4bbad8b5b10d9914997d5c38"
LEGACY = ("Langboard/langboard", HOST_COMMIT, "src/sdk/vendor")

# name: (file in the host's vendor directory, version, sha256)
ARTIFACTS = {
    "panel": ("langboard-app-panel-0.2.8-rc.4.tgz", "0.2.8-rc.4", "090adf0cf0497dc1452ba596cb0d2f8d243511a3cfda6d4367d86965829e4ebc"),
    "host-runtime": ("langboard-host-runtime-0.1.0-rc.4.tgz", "0.1.0-rc.4", "24427f7e69d7dd5b2a22e7d5245af286d84b6acc4dee73b10d228b37b08c35b8"),
    "python": ("langboard_sdk-0.2.45rc15-py3-none-any.whl", "0.2.45rc15", "282cb3389059700f6f9a565b050fee7a14f55773408b5c029e809165be491ecf"),
}
SOURCES = {"panel": WEB_UI, "host-runtime": WEB_UI, "python": LEGACY}
# The browser module inside the panel archive (`package/dist/index.mjs`): the bytes a host's
# own resource manifest reports as its panel SDK, and the bytes the package ships as
# panel/sdk/index.mjs.
PANEL_MODULE = "package/dist/index.mjs"
PANEL_MODULE_SHA256 = "8a9d085e2840cc31e0ac5d08441c9f4246b7a167f37684bb3329731ca32c544b"


def directory() -> Path:
    return Path(os.environ.get("TWEEZER_SDK_DIR") or ROOT / "dist" / "sdk")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def artifact(name: str) -> Path:
    """The verified file of one artifact, downloaded on first use."""
    filename, version, digest = ARTIFACTS[name]
    path = directory() / filename
    if path.is_file() and sha256(path.read_bytes()) == digest:
        return path
    if os.environ.get("TWEEZER_SDK_DIR"):
        raise SystemExit(f"{path} is missing or is not {filename} {version} (sha256 {digest})")
    repository, commit, folder = SOURCES[name]
    headers = {"Accept": "application/vnd.github.raw"}
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = f"https://api.github.com/repos/{repository}/contents/{folder}/{filename}?ref={commit}"
    try:
        with urlopen(Request(url, headers=headers), timeout=120) as response:
            data = response.read()
    except HTTPError as error:
        if error.code not in (401, 403, 404):
            raise
        raise SystemExit(
            f"{filename} is not readable from {repository} at {commit[:9]} ({error.code}). "
            "Sign in with gh and set GH_TOKEN=$(gh auth token), or name the files with TWEEZER_SDK_DIR."
        ) from None
    if sha256(data) != digest:
        raise SystemExit(f"{filename} from {repository} {commit[:9]} does not match its reviewed digest")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else "ensure"
    if command == "ensure":
        for name, (filename, version, _) in ARTIFACTS.items():
            print(f"{name:13} {version:11} {artifact(name)}")
    elif command == "path" and len(sys.argv) == 3 and sys.argv[2] in ARTIFACTS:
        print(artifact(sys.argv[2]))
    else:
        raise SystemExit(__doc__)
