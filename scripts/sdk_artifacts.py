#!/usr/bin/env python3
"""The Langboard SDK artifacts Tweezer is built and checked against.

Langboard hands its SDK to every app as reviewed packages, so Tweezer takes them
as packages too and never keeps a hand-edited copy. The pins below are what the
host's `production` branch vendors in `src/sdk/vendor` at HOST_COMMIT, with the
digests its `provenance.json` records there. A file is downloaded once from that
public commit into `dist/sdk/`, checked against its digest and reused from then on.

    python3 scripts/sdk_artifacts.py ensure          # download and verify what is missing
    python3 scripts/sdk_artifacts.py path panel      # print where a file sits

TWEEZER_SDK_DIR names a directory that already holds the files, for an offline run.
"""
from __future__ import annotations
import hashlib
import os
import sys
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
HOST_COMMIT = "ea2c75b5033736db4bbad8b5b10d9914997d5c38"
RAW = f"https://raw.githubusercontent.com/Langboard/langboard/{HOST_COMMIT}/src/sdk/vendor"

# name: (file in the host's src/sdk/vendor, version, sha256)
ARTIFACTS = {
    "panel": ("langboard-app-panel-0.2.8-rc.3.tgz", "0.2.8-rc.3", "9cd3d4b7e975f9dc78bd2b9b857a4c1af8a6af140a709a26fd657ab2e4fd18e4"),
    "host-runtime": ("langboard-host-runtime-0.1.0-rc.3.tgz", "0.1.0-rc.3", "5b305042a92fba24772c192c25367927a085bd8c547bea86b9b02e78c61cc7b3"),
    "python": ("langboard_sdk-0.2.45rc15-py3-none-any.whl", "0.2.45rc15", "282cb3389059700f6f9a565b050fee7a14f55773408b5c029e809165be491ecf"),
}
# The browser module inside the panel archive (`package/dist/index.mjs`): the bytes a host's
# own resource manifest reports as its panel SDK, and the bytes the package ships as
# panel/sdk/index.mjs.
PANEL_MODULE = "package/dist/index.mjs"
PANEL_MODULE_SHA256 = "02ce3e3a6d41f60b654dbf6ccf298c7a5d1334ca8d2a2c9ad9143c35f4ae901c"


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
    with urlopen(f"{RAW}/{filename}", timeout=120) as response:
        data = response.read()
    if sha256(data) != digest:
        raise SystemExit(f"{filename} from Langboard/langboard {HOST_COMMIT[:9]} does not match its reviewed digest")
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
