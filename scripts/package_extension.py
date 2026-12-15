"""Package the built MV3 extension for local QA and Chrome Web Store upload.

`tweezer-chrome-<version>.zip` keeps the manifest key (the Chrome Web Store item's
public key), so unpacked builds and the store install share the extension ID
ipfidfcpmmjbeeejfiidbalbaholffio and setup links to setup.html are valid
everywhere. The `-store` variant without the key is kept for comparison only.
"""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "dist" / "extension"
manifest = json.loads((SOURCE / "manifest.json").read_bytes())
# Everything the build produced is part of the package; nothing else lives there.
names = sorted(path.relative_to(SOURCE).as_posix() for path in SOURCE.rglob("*") if path.is_file())
required = {
    "manifest.json", "style.css", "content.js", "mic.html", "mic.js",
    manifest["background"]["service_worker"], manifest["side_panel"]["default_path"],
    *manifest["icons"].values(),
    *(resource for entry in manifest.get("web_accessible_resources", []) for resource in entry["resources"]),
}
missing = sorted(name for name in required if name not in names)
assert not missing, f"built extension is missing: {missing}"


def write_zip(target: Path, *, strip_key: bool) -> None:
    with ZipFile(target, "w") as archive:
        for name in names:
            if name == "manifest.json" and strip_key:
                store_manifest = {k: v for k, v in manifest.items() if k != "key"}
                data = (json.dumps(store_manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
            else:
                data = (SOURCE / name).read_bytes()
            entry = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_DEFLATED
            archive.writestr(entry, data)
    print(f"{hashlib.sha256(target.read_bytes()).hexdigest()}  {target}")


version = manifest["version"]
write_zip(SOURCE.parent / f"tweezer-chrome-{version}.zip", strip_key=False)
write_zip(SOURCE.parent / f"tweezer-chrome-{version}-store.zip", strip_key=True)
