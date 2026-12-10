"""Package the built MV3 extension for both local QA and Chrome Web Store upload."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "dist" / "extension"
manifest = json.loads((SOURCE / "manifest.json").read_bytes())
files = {
    "manifest.json", "composer.js", "content.js", "style.css",
    manifest["background"]["service_worker"], manifest["side_panel"]["default_path"],
    *manifest["icons"].values(),
}


def write_zip(target: Path, *, strip_key: bool) -> None:
    contents = []
    for name in sorted(files):
        if name == "manifest.json" and strip_key:
            store_manifest = {k: v for k, v in manifest.items() if k != "key"}
            data = (json.dumps(store_manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        else:
            data = (SOURCE / name).read_bytes()
        contents.append((name, data))
    with ZipFile(target, "w") as archive:
        for name, data in contents:
            entry = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_DEFLATED
            archive.writestr(entry, data)
    print(f"{hashlib.sha256(target.read_bytes()).hexdigest()}  {target}")


version = manifest["version"]
write_zip(SOURCE.parent / f"tweezer-chrome-{version}.zip", strip_key=False)
write_zip(SOURCE.parent / f"tweezer-chrome-{version}-store.zip", strip_key=True)
