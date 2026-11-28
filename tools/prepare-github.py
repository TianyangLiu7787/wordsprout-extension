"""Copy the public project files into an existing GitHub checkout."""

import argparse
import importlib.util
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    args = parser.parse_args()
    target = args.checkout.resolve()
    if target == ROOT or not (target / ".git").is_dir():
        parser.error("Choose a separate existing Git checkout")
    spec = importlib.util.spec_from_file_location("release_package", ROOT / "tools/package-release.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    files = module.runtime_files()
    files.extend(ROOT / name for name in ("README.md", "PRIVACY.md", "CHANGELOG.md", ".gitignore", "AGENTS.md"))
    for name in ("docs", "tests", "tools", ".github", ".githooks", "server"):
        files.extend(p for p in (ROOT / name).rglob("*")
                     if p.is_file() and not any(part in p.relative_to(ROOT).parts for part in ("__pycache__", ".wrangler", "node_modules", "dist"))
                     and not p.name.startswith((".dev.vars", ".env")) and p.suffix != ".pyc")
    for source in files:
        destination = target / source.relative_to(ROOT)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)
    print(f"Prepared {len(files)} files in {target}")


if __name__ == "__main__":
    main()
