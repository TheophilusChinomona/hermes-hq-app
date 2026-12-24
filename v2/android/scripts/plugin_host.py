"""Sync Android's dashboard runtime and its notices from the pinned HQ native tree."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "app/src/main/assets"
RUNTIME = ASSETS / "plugin-host"
NOTICES = ASSETS / "notices"


def mobile_host(script: bytes) -> bytes:
    # scripts/plugin-host/host.jsx, Page: the async bundle can finish between React's
    # first render (registered.get) and its effect (listeners.add). Check the current
    # component once after subscribing. Preserve component identity on every normal
    # mount, with no timer or re-registration of plugin code.
    original = b"J0.add(u),()=>J0.delete(u)},[]);let t=xa.get(pi.name);"
    patched = b"J0.add(u),t!==xa.get(pi.name)&&u(),()=>J0.delete(u)},[]);let t=xa.get(pi.name);"
    if script.count(original) != 1:
        raise SystemExit("Review the pinned dashboard Page subscription before regenerating Android")
    return script.replace(original, patched)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("native", type=Path, help="Local clone of the native iOS project")
    args.add_argument("--check", action="store_true")
    options = args.parse_args()
    pin = re.search(r"^REV = '([0-9a-f]{40})'$", (ROOT.parent / "scripts/workspace.py").read_text(), re.M)[1]

    def source(name):
        return subprocess.check_output(["git", "-C", options.native, "show", f"{pin}:App/Resources/{name}"])

    def destination(path, data):
        if path.exists() and path.read_bytes() == data:
            return
        if options.check:
            raise SystemExit(f"Run scripts/plugin_host.py to update {path.relative_to(ROOT)}")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    for filename in ("plugin-host.js", "plugin-host.css", "tailwind.js"):
        data = source("PluginHost/" + filename)
        destination(RUNTIME / filename, mobile_host(data) if filename == "plugin-host.js" else data)

    notices = json.loads(source("Licenses/extra.json"))["extra"]
    libraries = []
    for display, package, repository in [
        ("React", "react", "facebook/react"),
        ("ReactDOM", "react-dom", "facebook/react"),
        ("Tailwind CSS", "tailwindcss-browser", "tailwindlabs/tailwindcss"),
    ]:
        entry, = [item for item in notices if item["name"] == f"{display} (plugin pages)"]
        text = entry["text"].encode()
        name = hashlib.sha256(text).hexdigest() + ".txt"
        destination(NOTICES / name, text)
        libraries.append(dict(group="hq.pluginhost", name=package, version=entry["version"], title=entry["name"],
                              license=entry["license"], source="https://github.com/" + repository, files=[name]))

    def encoded(items):
        return (json.dumps({"libraries": items}, indent=2, ensure_ascii=False) + "\n").encode()

    destination(NOTICES / "plugin-host.json", encoded(libraries))
    for index in (NOTICES / "index.json", ROOT / "app/src/fcm/assets/notices/firebase.json"):
        keep = [item for item in json.loads(index.read_bytes())["libraries"] if item["group"] != "hq.pluginhost"]
        destination(index, encoded(keep + libraries))
    print("Dashboard host and notices match native revision", pin)


if __name__ == "__main__":
    main()
