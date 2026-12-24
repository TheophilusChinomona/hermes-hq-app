#!/usr/bin/env python3
"""Check the published Hermes release, or compare two tags in a local Hermes checkout."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM = "https://github.com/NousResearch/hermes-agent"
SPEC = "apps/shared/src/gateway-contract.openrpc.json"
ROUTERS = ["hermes_cli/web_routers", "hermes_cli/web_server.py", "hermes_cli/dashboard_auth"]
CLIENT = [*ROUTERS, "apps/desktop/src", "apps/shared/src", "web/src", "tui_gateway/contracts",
          "gateway/session*", "gateway/plugin_cards.py", "speech/voice", "plugins/model-providers"]
TAG = r"v\d+\.\d+\.\d+"


def version(tag):
    if not re.fullmatch(TAG, tag):
        raise ValueError(f"Expected a stable Hermes release, got {tag!r}")
    return tuple(map(int, tag[1:].split(".")))


def baseline():
    notice = (ROOT / "THIRD_PARTY.md").read_text()
    match = re.search(rf"Hermes Agent `({TAG})`, `apps/shared/src`, revision `([a-f0-9]{{40}})`", notice)
    if not match:
        raise ValueError("Missing Hermes release and revision in THIRD_PARTY.md")
    return match.groups()


def git(*args):
    return subprocess.check_output(["git", *args], text=True, timeout=120)


def check_latest(tag, revision):
    # Tags also include historical calendar versions and unpublished release candidates.
    url = "https://api.github.com/repos/NousResearch/hermes-agent/releases/latest"
    with urllib.request.urlopen(url, timeout=25) as response:
        release = json.load(response)
    latest = release["tag_name"]
    if release["draft"] or release["prerelease"] or version(latest) < version(tag):
        raise ValueError(f"Unexpected release {latest}, HQ tracks {tag}")
    ref = f"refs/tags/{tag}"
    refs = {name: sha for sha, name in (line.split() for line in
            git("ls-remote", "--tags", UPSTREAM + ".git", ref, ref + "^{}").splitlines())}
    if refs.get(ref + "^{}", refs.get(ref)) != revision:
        raise ValueError(f"Upstream tag {tag} is missing or no longer matches {revision}")
    if latest != tag:
        print(f"UPDATE_AVAILABLE {tag} -> {latest}\n{UPSTREAM}/compare/{tag}...{latest}")
        return 2
    print(f"UP_TO_DATE {tag} ({revision})")
    return 0


def changes(old, new):
    return {"added": sorted(new.keys() - old.keys()), "removed": sorted(old.keys() - new.keys()),
            "changed": sorted(key for key in old.keys() & new.keys() if old[key] != new[key])}


def events(source):
    event_map = re.search(r"export interface BackendGatewayEventMap\s*\{(.*?)\n\}", source, re.S)
    if not event_map:
        raise ValueError("Could not read the Hermes WebSocket event map")
    return dict(re.findall(r"^\s*'([^']+)'\s*:\s*([^\n]+)", event_map[1], re.M))


def routes_in(patch):
    """Routes on the added and removed lines of a -U0 diff, whether decorated or registered by a call."""
    found = {}
    for sign in "+-":
        # One side of the diff reads as source, so a decorator can continue on the next line.
        side = "\n".join(line[1:] if line.startswith(sign) and not line.startswith(sign * 3) else ""
                         for line in patch.splitlines())
        rows = {f"{verb.upper()} {path}" for verb, path in re.findall(
            r'''^\s*@\w+\.(get|post|put|patch|delete|websocket)\(\s*["']([^"']+)''', side, re.M)}
        for path, options in re.findall(
                r'''\.add_api_route\(\s*f?["']([^"']+)["']((?:[^()]|\([^()]*\))*)\)''', side):
            methods = re.search(r"methods\s*=\s*[\[({]([^\])}]*)", options)
            verbs = re.findall(r"[A-Za-z]+", methods[1]) if methods else ["GET"]
            rows |= {f"{verb.upper()} {path}" for verb in verbs}
        found[sign] = rows
    return found


def compare(repo, start, end):
    version(start)
    version(end)

    def source(*args):
        return git("-C", str(repo), *args)

    def contract(tag):
        return json.loads(source("show", f"refs/tags/{tag}:{SPEC}"))

    old, new = contract(start), contract(end)
    result = {}
    for group in ("methods", "x-canonical-methods", "x-server-requests", "x-notifications"):
        result[group] = changes(*({entry["name"]: entry for entry in spec[group]} for spec in (old, new)))
    generated = "apps/shared/src/gateway-contract.generated.ts"
    result["websocket"] = changes(*(events(source("show", f"refs/tags/{tag}:{generated}"))
                                    for tag in (start, end)))
    before, after = (spec["components"]["schemas"] for spec in (old, new))
    result["schemas"] = changes(before, after)
    result["fields"] = {name: changes(before[name].get("properties", {}), after[name].get("properties", {}))
                        for name in result["schemas"]["changed"]}
    # Inspect changed decorators separately from OpenRPC. A moved handler can be registered elsewhere.
    patch = source("diff", "--no-ext-diff", "-U0", f"refs/tags/{start}", f"refs/tags/{end}", "--", *ROUTERS)
    routes = routes_in(patch)
    result["route_decorators"] = {"added": sorted(routes["+"] - routes["-"]),
                                  "removed": sorted(routes["-"] - routes["+"])}
    note = None
    if source("rev-parse", "--is-shallow-repository").strip() == "true":
        note = "Shallow checkout: client commit list omitted"
    elif subprocess.run(["git", "-C", str(repo), "merge-base", f"refs/tags/{start}", f"refs/tags/{end}"],
                        capture_output=True, timeout=120).returncode:
        note = "The tags share no history: client commit list omitted"
    if note:
        result["client_commits"], result["notes"] = None, [note]
    else:
        result["client_commits"] = source("log", "--format=%h %s", f"refs/tags/{start}..refs/tags/{end}",
                                          "--", *CLIENT).splitlines()
    print(json.dumps(result, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check-latest", action="store_true", help="Exit 2 for a new stable release, 1 on failure")
    mode.add_argument("--repo", type=Path, help="Compare local Hermes tags, including client-facing commits")
    parser.add_argument("--from", dest="start", help="Start tag, defaults to HQ's vendored release")
    parser.add_argument("--to", dest="end", help="End tag for --repo")
    args = parser.parse_args()
    tag, revision = baseline()
    if args.check_latest:
        if args.start or args.end:
            parser.error("--from and --to require --repo")
        return check_latest(tag, revision)
    if not args.end:
        parser.error("--repo requires --to")
    compare(args.repo, args.start or tag, args.end)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        sys.exit(f"Could not verify Hermes release. {error}")
