#!/usr/bin/env python3
"""Rebuild assets/HermesHQScreenSetup.zip from an earlier one with edited source files.

  python3 scripts/screen_setup_archive.py <old.zip> <edited hermes-hq-screen-setup folder> <new.zip>

Only existing text sources may change. The signed "Hermes HQ Screen.app" is copied byte for byte with its
permissions, so its signature and notarization ticket stay valid. Prints the size and SHA-256 to pin in
electron/screenSetup.ts and native/screen-setup.patch.
"""
import hashlib
import sys
import zipfile
from pathlib import Path

ROOT = "hermes-hq-screen-setup"
APP = ROOT + "/Hermes HQ Screen.app/"


def main(old, folder, new):
    folder = Path(folder)
    changed = []
    with zipfile.ZipFile(old) as source, zipfile.ZipFile(new, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for info in source.infolist():
            data = source.read(info)
            if not info.is_dir() and not info.filename.startswith(APP):
                edited = (folder / info.filename.removeprefix(ROOT + "/")).read_bytes()
                if edited != data:
                    changed.append(info.filename)
                    data = edited
            out.writestr(info, data, zipfile.ZIP_DEFLATED, 9)
    data = Path(new).read_bytes()
    print(*changed, len(data), hashlib.sha256(data).hexdigest(), sep="\n")


if __name__ == "__main__":
    main(*sys.argv[1:4])
