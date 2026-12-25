#!/usr/bin/env python3
"""Build the Langboard package with the SDK's own packager.

`python -m langboard_sdk.package` is how Langboard builds a portable app ZIP: it
checks the declaration and every panel file by the rules the host installs by and
writes the archive always the same way. The packager is the reviewed Python SDK
wheel pinned in scripts/sdk_artifacts.py.

Writes dist/tweezer-<version>.zip and, with the same bytes, the fixed asset
name the Langboard official catalog downloads from the GitHub release.
"""
from __future__ import annotations
import hashlib
import json
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

from sdk_artifacts import ARTIFACTS, ROOT, artifact

VERSION = json.loads((ROOT / "manifest.json").read_bytes())["declaration"]["version"]
OUT = ROOT / "dist" / f"tweezer-{VERSION}.zip"
CATALOG_ASSET = "langboard-app-tweezer.zip"

# The wheel is read from a scratch directory and imported from there: nothing is installed.
sys.dont_write_bytecode = True
with tempfile.TemporaryDirectory(prefix="tweezer-sdk-") as scratch:
    with ZipFile(artifact("python")) as wheel:
        wheel.extractall(scratch)
    sys.path.insert(0, scratch)
    from langboard_sdk.package import build_package

    build_package(ROOT / "manifest.json", ROOT / "panel", OUT)

digest = hashlib.sha256(OUT.read_bytes()).hexdigest()
catalog = OUT.with_name(CATALOG_ASSET)
catalog.write_bytes(OUT.read_bytes())
print(f"{OUT} sha256={digest} (langboard-sdk {ARTIFACTS['python'][1]})")
print(f"{catalog} (same bytes; the asset name the official catalog looks for)")
