"""Build a release ZIP from the extension's runtime files only."""

import argparse
import hashlib
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parent.parent
RUNTIME_FILES = (
    "manifest.json", "background.js", "matcher.js", "browser-translate.js",
    "ai-providers.js", "ai-view.js", "gpt-learning.js", "page-highlights.js",
    "touch-selection.js", "sync-config.js", "sync-client.js", "account-sync.js",
    "content.js", "sidepanel.html", "sidepanel.css", "sidepanel.js",
    "pdf-reader.html", "pdf-reader.css", "pdf-reader.mjs",
)
RUNTIME_DIRS = ("_locales", "dictionary", "icons", "vendor")


def runtime_files():
    files = [ROOT / name for name in RUNTIME_FILES]
    for name in RUNTIME_DIRS:
        directory = ROOT / name
        if not directory.is_dir():
            raise FileNotFoundError(directory)
        files.extend(p for p in directory.rglob("*") if p.is_file())
    for file in files:
        if not file.is_file():
            raise FileNotFoundError(file)
    return sorted(files, key=lambda p: p.relative_to(ROOT).as_posix())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--version", help="Expected manifest version, without v")
    args = parser.parse_args()
    version = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))["version"]
    if args.version and args.version != version:
        parser.error(f"manifest version {version} does not match {args.version}")
    args.output.mkdir(parents=True, exist_ok=True)
    target = args.output / f"WordSprout-Edge-Store-v{version}.zip"
    files = runtime_files()
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for file in files:
            info = zipfile.ZipInfo(file.relative_to(ROOT).as_posix(), date_time=(2020, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, file.read_bytes(), compresslevel=9)
    checksum = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix(".zip.sha256").write_text(f"{checksum}  {target.name}\n", encoding="utf-8")
    print(f"Built {target.name}: {len(files)} files, SHA-256 {checksum}")


if __name__ == "__main__":
    main()
