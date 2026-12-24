#!/usr/bin/env python3
"""Export the native chat background catalog and 82 JPEGs locally on macOS.

Usage: python3 -B regenerate.py NATIVE_REPOSITORY FULL_COMMIT DESTINATION_ASSETS_DIRECTORY
Use a trusted local Git commit and the matching Apple Swift toolchain (Swift 6.2 or newer).
Run using the same worker queue as other build steps.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

PRESETS = "App/Theme/BackdropPresets.swift"
ART = "Packages/WallpaperArt/Sources/WallpaperArt"
QUALITIES = (86, 82, 78, 74, 70, 66, 62, 58)
BUDGET = 15_000_000

# All four painters dispatch independent chunks. Keep each original chunk and
# its original ordering within the chunk, and run them on this one thread.
SERIAL_QUEUE = """nonisolated enum DispatchQueue {
    @inline(__always) static func concurrentPerform(iterations: Int, execute: @Sendable (Int) -> Void) {
        for i in 0..<iterations { execute(i) }
    }
}
"""


def extract(repo, commit, work, env):
    def git(*args, data=None):
        return subprocess.check_output(["/usr/bin/git", "--no-replace-objects", "-C", repo, *args],
                                       cwd=work, input=data, env=env)

    if git("cat-file", "-t", commit).strip() != b"commit":
        raise ValueError("Expected a local commit object")
    paths = {}
    for row in git("ls-tree", "-r", "-z", commit, "--", PRESETS, ART).split(b"\0"):
        if not row:
            continue
        info, name = row.decode().split("\t", 1)
        mode, kind, oid = info.split()
        if not name.endswith(".swift"):
            continue
        if (mode != "100644" or kind != "blob" or
                (name != PRESETS and not re.fullmatch(ART + r"/(?:\w+/)*\w+\.swift", name))):
            raise ValueError(f"Unexpected source entry {name!r}")
        paths[name] = oid
    if PRESETS not in paths or ART + "/WallpaperArt.swift" not in paths:
        raise ValueError("Missing BackdropPresets.swift or WallpaperArt.swift at this revision")

    request = "".join(oid + "\n" for oid in paths.values()).encode()
    stream = io.BytesIO(git("cat-file", "--batch", data=request))
    for name, oid in paths.items():
        actual, kind, length = stream.readline().decode().split()
        content = stream.read(int(length))
        if actual != oid or kind != "blob" or len(content) != int(length) or stream.read(1) != b"\n":
            raise ValueError(f"Invalid Git blob for {name}")
        target = work / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    return sorted(name for name in paths if name != PRESETS)


def encode_catalog(rows):
    ids = {r["id"] for r in rows}
    if len(rows) != 53 or len({i.lower() for i in ids}) != 53 or len({r["title"] for r in rows}) != 53:
        raise ValueError("Expected 53 distinct presets and labels")
    pairs = 0
    for row in rows:
        if not re.fullmatch(r"[a-z][A-Za-z0-9]*", row["id"]) or not row["group"] or not row["title"]:
            raise ValueError("Invalid preset ID, title or group")
        fields = {"id", "title", "group"}
        if row["group"] == "Solids" and row["id"] != "solidTint":
            fields |= {"light", "dark"}
            pairs += 1
            if not all(re.fullmatch("#[0-9A-F]{6}", row[key]) for key in ("light", "dark")):
                raise ValueError("Invalid solid pigment")
        if set(row) != fields:
            raise ValueError("Unexpected catalog fields")
    if pairs != 10 or not {"solidTint", "glow"} <= ids:
        raise ValueError("Expected ten fixed pigments and two theme colors")
    lines = [json.dumps(row, sort_keys=True, ensure_ascii=False, separators=(",", ":")) for row in rows]
    return ("[\n  " + ",\n  ".join(lines) + "\n]\n").encode()


def export(repo, commit, dest, work):
    env = dict(PATH="/usr/bin:/bin:/usr/sbin:/sbin", HOME=str(work), CFFIXED_USER_HOME=str(work),
               TMPDIR=str(work) + "/", LC_ALL="C", GIT_NO_LAZY_FETCH="1", GIT_OPTIONAL_LOCKS="0",
               GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1",
               CLANG_MODULE_CACHE_PATH=str(work / "modules"), SWIFT_DETERMINISTIC_HASHING="1",
               VECLIB_MAXIMUM_THREADS="1", OMP_NUM_THREADS="1", xcrun_nocache="1")
    if os.environ.get("DEVELOPER_DIR"):
        env["DEVELOPER_DIR"] = os.environ["DEVELOPER_DIR"]
    sources = extract(repo, commit, work, env)
    (work / "Serial.swift").write_text(SERIAL_QUEUE)

    def run(*cmd):
        return subprocess.check_output(["/usr/sbin/taskpolicy", "-b", *cmd], cwd=work, env=env)

    swiftc = ["/usr/bin/xcrun", "--no-cache", "--sdk", "macosx", "swiftc", "-swift-version", "6",
              "-parse-as-library", "-j", "1", "-num-threads", "1", "-whole-module-optimization",
              "-module-cache-path", "modules"]
    print(f"Compiling {len(sources)} WallpaperArt sources at {commit}", flush=True)
    run(*swiftc, "-Osize", "-emit-library", "-static", "-emit-module", "-module-name", "WallpaperArt",
        "-emit-module-path", "WallpaperArt.swiftmodule", "-o", "libWallpaperArt.a", "Serial.swift", *sources)
    run(*swiftc, "-O", "-I", ".", "-L", ".", "-lWallpaperArt", PRESETS,
        Path(__file__).resolve().with_name("Export.swift"), "-o", "export")

    rows = json.loads(run("./export", "catalog"))
    catalog = encode_catalog(rows)
    (work / "presets.json").write_bytes(catalog)
    pictures = [r["id"] for r in rows if r["group"] != "Solids" and r["id"] != "glow"]
    if len(pictures) != 41:
        raise ValueError("Expected 41 pictures")
    stems = []
    for picture in pictures:
        for mode in ("light", "dark"):
            stem = f"{picture}_{mode}"
            print(f"{len(stems)+1:2d}/82  {stem}", flush=True)
            run("./export", "render", picture, mode, *map(str, QUALITIES))
            stems.append(stem)

    for quality in QUALITIES:
        paths = {f"{stem}.jpg": work / f"{stem}_{quality}.jpg" for stem in stems}
        total = len(catalog) + sum(path.stat().st_size for path in paths.values())
        print(f"ImageIO quality {quality / 100:.2f} uses {total:,} bytes including the catalog")
        if total <= BUDGET:
            break
    else:
        print("Warning: even the lowest quality exceeds the preferred 15 MB budget.", file=sys.stderr)
    run("./export", "verify", *paths.values())
    if len({hashlib.sha256(p.read_bytes()).digest() for p in paths.values()}) != 82:
        raise ValueError("Duplicate image output")
    dest.mkdir(exist_ok=True)
    for filename, path in paths.items():
        path.replace(dest / filename)
    (work / "presets.json").replace(dest / "presets.json")
    print(f"Verified 53 presets and 82 JPEGs in {dest}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("repo", type=Path)
    parser.add_argument("commit")
    parser.add_argument("destination", type=Path, help="the flat assets directory")
    args = parser.parse_args()
    repo, dest = args.repo.resolve(strict=True), args.destination.resolve()
    if not re.fullmatch("[0-9a-f]{40}", args.commit):
        parser.error("Pass a full lowercase Git commit hash")
    if dest == repo or repo in dest.parents or args.destination.is_symlink():
        parser.error("Use a separate destination directory outside the source repository")
    os.nice(19)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".backdrops-", dir=dest.parent) as tmp:
        export(repo, args.commit, dest, Path(tmp))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
