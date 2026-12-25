#!/usr/bin/env python3
"""Put the official panel SDK into the package, or check that it is the one there.

The package ships one SDK file, `panel/sdk/index.mjs`: the browser module of
`@langboard/app-panel` exactly as the reviewed package holds it — one bundle
without bare imports, which a static panel needs. Nothing in it is edited here.
A newer SDK is a new pin in sdk_artifacts.py followed by this script.

    python3 scripts/sync_panel_sdk.py           # write the module into the package
    python3 scripts/sync_panel_sdk.py --check   # exit 1 when the package's copy differs
"""
from __future__ import annotations
import hashlib
import sys
import tarfile
from pathlib import Path

from sdk_artifacts import ARTIFACTS, PANEL_MODULE, PANEL_MODULE_SHA256, ROOT, artifact

TARGET = ROOT / "panel" / "sdk" / "index.mjs"


def official_module() -> bytes:
    with tarfile.open(artifact("panel"), "r:gz") as archive:
        data = archive.extractfile(archive.getmember(PANEL_MODULE)).read()
    if hashlib.sha256(data).hexdigest() != PANEL_MODULE_SHA256:
        raise SystemExit(f"{PANEL_MODULE} in the panel archive is not the reviewed module")
    return data


if __name__ == "__main__":
    official = official_module()
    _, version, _ = ARTIFACTS["panel"]
    current = TARGET.read_bytes() if TARGET.is_file() else b""
    if sys.argv[1:] == ["--check"]:
        if current != official:
            raise SystemExit(f"{TARGET.relative_to(ROOT)} is not the official @langboard/app-panel {version} module; run scripts/sync_panel_sdk.py")
        print(f"panel/sdk/index.mjs is the official @langboard/app-panel {version} module (sha256 {PANEL_MODULE_SHA256})")
    elif not sys.argv[1:]:
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        if current != official:
            TARGET.write_bytes(official)
        print(f"panel/sdk/index.mjs: @langboard/app-panel {version} ({len(official)} bytes, sha256 {PANEL_MODULE_SHA256})")
    else:
        raise SystemExit(__doc__)
