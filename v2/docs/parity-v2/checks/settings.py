"""Recheck the 100 Hermes settings against an isolated, synthetic local profile."""

import argparse
import contextlib
import csv
import io
import json
import os
from pathlib import Path
import runpy
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def verify(condition, message):
    if not condition:
        raise ValueError(message)


def offline(*args, **kwargs):
    raise OSError("Network disabled during the local settings audit")


def sample(key, field):
    examples = {
        "compression.threshold": 0.65, "compression.target_ratio": 0.25,
        "tts.xai.speed": 1.1, "tts.xai.bit_rate": 96000, "tts.xai.sample_rate": 16000,
        "timezone": "Europe/Zurich", "terminal.cwd": "/tmp/hq-fictional",
        "model_context_length": 64_000, "agent.reasoning_effort": "low",
        "agent.image_input_mode": "native", "agent.tool_use_enforcement": "off",
        "stt.local.language": "de",
        "stt.elevenlabs.language_code": "deu", "tts.xai.language": "de",
        "desktop.repo_scan_roots": ["/tmp/hq-fictional"], "desktop.repo_scan_exclude_paths": ["build"],
        "command_allowlist": ["echo HQ_FICTIONAL_PROBE"],
    }
    if key in examples:
        return examples[key]
    value = field.get("value")
    kind = field["kind"]
    if kind == "boolean":
        return not value
    if kind == "select":
        return next((x for x in field["options"] if x != value), value)
    if kind == "list":
        return ["FIXTURE_VARIABLE"]
    if kind == "number":
        return (value or 20) + 1
    verify(kind == "string", f"New field type for {key}")
    return "fictional-sample"


def check_list(call):
    key = "fallback_providers"

    def read():
        return call("agentAdvanced", key=key)

    def put(rows, revision):
        edit = dict(action="list", entries=rows, confirm=key, revision=revision)
        return call("agentAdvanced", key=key, edit=edit)

    def check(expected):
        values = [item["values"] for item in read()["entries"]]
        verify(expected == values, "Unexpected fallback model order")

    a = {"provider": "fictional-one", "model": "example-1"}
    b = {"provider": "fictional-two", "model": "example-2"}
    check([])
    stale = read()["revision"]
    put([a, b], stale)
    check([a, b])
    try:
        put([], stale)
    except Exception as error:
        verify("changed" in str(error), "Unexpected fallback edit refusal")
    else:
        raise ValueError("A stale fallback edit succeeded")
    check([a, b])
    put([1, 0], read()["revision"])
    check([b, a])
    put([1], read()["revision"])
    check([a])
    put([], read()["revision"])
    check([])
    print("Fallback list passed add, reload, stale refusal, reorder, remove and clear.")


def worker(gateway, mode):
    home = Path.home().resolve()
    verify(home == Path.cwd().resolve() and home.name.startswith("hq-settings-check-"), "Temporary home required")
    socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = offline
    profile = home / ".hermes"
    if mode != "Restart":
        profile.mkdir()
    if mode == "Seeded":
        (profile / "config.yaml").write_text(
            "stt:\n  provider: local\nterminal:\n  singularity_image: fictional.sif\n", encoding="utf-8")
    with (HERE.parent / "hq-v2-settings.csv").open(encoding="utf-8", newline="") as stream:
        rows = {r["Hermes key"]: r for r in csv.DictReader(stream)}
    verify(len(rows) == 100, "Expected 100 canonical keys")
    agent = runpy.run_path(str(ROOT / "electron/agent.py"))

    def call(op="agentConfig", **payload):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return agent["run"](payload, gateway, profile, op)

    snapshot = call()
    fields = {f["key"]: f for f in snapshot["fields"] if f["key"] in rows}
    expected = home / "expected.json"
    if mode == "Restart":
        saved = json.loads(expected.read_text(encoding="utf-8"))
        verify(len(saved) == 95 and saved["model_context_length"] == 0, "Unexpected restart fixture")
        mismatches = [k for k, v in saved.items() if k not in fields or fields[k].get("value") != v]
        verify(not mismatches, "After restart the settings differed for " + ", ".join(mismatches))
        verify(call("agentAdvanced", key="fallback_providers")["entries"] == [], "Fallback order changed")
        from hermes_cli.config import require_readable_config_before_write
        verify(require_readable_config_before_write()["terminal"]["singularity_image"] == "fictional.sif",
               "The plugin field was lost after restart")
        print("A new process confirmed Automatic, 94 other edits, the empty fallback list and the plugin field.")
        # Retain only the checked key names, never profile data, for the optional report.
        expected.write_text(json.dumps(sorted(saved)), encoding="utf-8")
        return
    changes = {}
    for key, row in rows.items():
        actual = fields[key].get("disabled", "available") if key in fields else "absent"
        label = {"special": "Dedicated", "absent": "Absent", "available": "Available"}.get(actual, "Disabled")
        verify(label == row[mode], f"{key} changed in {mode} from {row[mode]} to {label}. Review its test.")
        if mode == "Seeded" and label == "Available":
            value = sample(key, fields[key])
            if row["Write and reload"] == "One option":
                verify(value == fields[key].get("value"), f"{key} has a new option")
            else:
                verify(value != fields[key].get("value"), f"{key} needs a new example")
                changes[key] = value
    print(mode, len(snapshot["fields"]), "total fields,", len(fields), "of 100 reviewed keys represented")
    if mode == "Seeded":
        verify(len(changes) == 95, "Unexpected number of generic writes")
        before = (profile / "config.yaml").read_bytes()

        def reject(edits, reason):
            try:
                call("agentUpdate", revision=snapshot["revision"], changes=edits)
            except agent["Refusal"] as error:
                verify(reason in str(error), "Unexpected refusal for " + ", ".join(edits))
            else:
                raise ValueError("Invalid settings accepted")
            verify((profile / "config.yaml").read_bytes() == before, "A refused edit modified the profile")

        # Preserve the historical sample as a negative test. A bad value must
        # prevent even the valid edits in the same request from being saved.
        reject({**changes, "model_context_length": 32_768}, "64K")
        reject({"model_context_length": 63_999}, "64K")
        reject({"model_context_length": 100_000_001}, "100M")
        reject({"terminal.singularity_image": "changed.sif"}, "unavailable")
        reject({"toolsets": []}, "dedicated")
        reject({"stt.provider": "not-a-provider"}, "Invalid value")
        # This field used to accept a free-text sample. Use the current
        # choices for the round trip and check that an invalid mode is refused.
        modes = fields["code_execution.mode"]["options"]
        reject({"code_execution.mode": "local" if "local" not in modes else "invalid-mode"}, "Invalid value")
        print("Seven invalid writes left the profile unchanged.")
        call("agentUpdate", revision=snapshot["revision"], changes=changes)
        read = {f["key"]: f.get("value") for f in call()["fields"]}
        differences = [key for key, value in changes.items() if read.get(key) != value]
        verify(not differences, "Write mismatch for " + ", ".join(differences))
        print("95 distinct generic values saved and reloaded. Toolset setup was left untouched.")
        check_list(call)
        from hermes_cli.config import require_readable_config_before_write
        raw = require_readable_config_before_write()
        verify(raw["model"]["context_length"] == 64_000, "Context length did not reach the model")
        verify(raw["terminal"]["singularity_image"] == "fictional.sif", "Unsupported backend field was lost")
        stale = snapshot["revision"]
        try:
            call("agentUpdate", revision=stale, changes={"model_context_length": 0})
        except agent["Refusal"] as error:
            verify("changed" in str(error), "Unrelated save error")
        else:
            raise ValueError("A stale edit cleared the context setting")
        verify(require_readable_config_before_write()["model"]["context_length"] == 64_000, "Stale edit succeeded")
        call("agentUpdate", revision=call()["revision"], changes={"model_context_length": 0})
        actual = {f["key"]: f.get("value") for f in call()["fields"]}
        verify(actual["model_context_length"] == 0, "Automatic was not restored")
        verify(all(actual[k] == v for k, v in changes.items() if k != "model_context_length"),
               "Selecting Automatic changed an unrelated value")
        verify(require_readable_config_before_write()["terminal"]["singularity_image"] == "fictional.sif",
               "Selecting Automatic removed the plugin field")
        expected.write_text(json.dumps({**changes, "model_context_length": 0}), encoding="utf-8")
        print("Context length returned to Automatic. All other edits and the plugin field were preserved.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway", type=Path, required=True, help="Trusted local Hermes checkout and its venv")
    parser.add_argument("--worker", choices=["Fresh", "Seeded", "Restart"], help=argparse.SUPPRESS)
    parser.add_argument("--report", type=Path, help="New CSV file for the 100 key results. No setting values.")
    args = parser.parse_args()
    root = args.gateway.expanduser().resolve()
    runtime = root / "venv/bin/python"
    if not runtime.is_file():
        parser.error("Expected a checkout with venv/bin/python")
    if args.worker:
        worker(root, args.worker)
        return
    if args.report and args.report.exists():
        parser.error("Use a new output path for the settings report.")
    for mode in ("Fresh", "Seeded"):
        with TemporaryDirectory(prefix="hq-settings-check-") as tmp:
            env = {"HOME": tmp, "TMPDIR": tmp, "PATH": "/usr/bin:/bin:/opt/homebrew/bin",
                   "LANG": "en_US.UTF-8", "HERMES_DISABLE_LAZY_INSTALLS": "1"}
            command = [runtime, "-IB", Path(__file__).resolve(), "--gateway", root, "--worker"]
            subprocess.run([*command, mode], env=env, cwd=tmp, check=True)
            if mode == "Seeded":
                subprocess.run([*command, "Restart"], env=env, cwd=tmp, check=True)
                checked = set(json.loads((Path(tmp) / "expected.json").read_text(encoding="utf-8")))
    if args.report:
        with (HERE.parent / "hq-v2-settings.csv").open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        notes = {
            "K001": "64K persisted. Outside limits refused. Automatic persisted after restart.",
            "K002": "List ordering, stale refusal and clearing passed. Empty after restart.",
            "K032": "Only one option available.",
            "K033": "Only one option available.",
            "K040": "Dedicated setup. Generic edit refused.",
            "K044": "Absent from editor. Generic edit refused. Original plugin value preserved.",
            "K061": "Seeded profile only. Unknown provider refused. Saved selection survived restart.",
        }
        with args.report.open("x", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream, lineterminator="\n")
            writer.writerow(["Ref", "Hermes key", "Fresh", "Seeded", "Generic edit and restart", "Scope"])
            for row in rows:
                matched = row["Hermes key"] in checked
                verify(matched or row["Ref"] in notes, "Missing settings result")
                writer.writerow([row["Ref"], row["Hermes key"], row["Fresh"], row["Seeded"],
                                 "Passed" if matched else "Not applicable",
                                 notes.get(row["Ref"], "Saved and reloaded in a new adapter process.")])


if __name__ == "__main__":
    main()
