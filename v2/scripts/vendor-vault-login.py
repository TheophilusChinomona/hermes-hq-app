"""Copy only the reviewed login templates. Run against a pinned, verified Hermes source tree."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from runpy import run_path
import subprocess
import sys

BASE = Path(__file__).resolve().parent.parent
DEFAULT_OUT = BASE / "vendor" / "hermes" / "vault-login.generated.ts"
CLASSIFIER_REL = Path("agent") / "vault_login_classifier.py"
SHA1_RE = re.compile(r"^[0-9a-f]{40}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")

FIXTURE_ORIGIN = "https://login.example.test"
FIXTURE_NONCE = "8a3e74b1031f82de"
FIXTURE_CONTROLS = [{"index": 42, "token": "current-password", "value": "fixture"}]


def verify_upstream_source(repo_dir, *, expected_commit, expected_sha256):
    """Verify pinned 40-char commit SHA, clean tracked classifier file, and exact SHA-256 before execution."""
    if not SHA1_RE.fullmatch(expected_commit):
        raise ValueError(f"Expected a 40-char lowercase git commit SHA, got {expected_commit!r}")
    if not SHA256_RE.fullmatch(expected_sha256):
        raise ValueError(f"Expected a 64-char lowercase SHA-256 digest, got {expected_sha256!r}")
    repo = Path(repo_dir).resolve()
    actual_commit = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "HEAD"], text=True
    ).strip()
    if actual_commit != expected_commit:
        raise ValueError(
            f"Refusing to execute unpinned Hermes checkout: HEAD is {actual_commit}, expected {expected_commit}"
        )
    status = subprocess.check_output(
        ["git", "-C", str(repo), "status", "--porcelain", "--", str(CLASSIFIER_REL)],
        text=True,
    ).strip()
    if status:
        raise ValueError(f"Refusing to execute modified classifier file: {status}")
    source = repo / CLASSIFIER_REL
    if not source.is_file() or source.is_symlink():
        raise ValueError(f"Missing classifier file: {source}")
    actual_sha256 = hashlib.sha256(source.read_bytes()).hexdigest()
    if actual_sha256 != expected_sha256:
        raise ValueError(
            f"Classifier SHA-256 mismatch: actual {actual_sha256}, expected {expected_sha256}"
        )
    return source, actual_commit


def render_templates(source, commit):
    classifier = run_path(str(source))
    templates = {
        "inspect": classifier["build_inspection_js"](FIXTURE_NONCE),
        "fill": classifier["build_fill_js"](FIXTURE_CONTROLS, expected_origin=FIXTURE_ORIGIN, nonce=FIXTURE_NONCE),
        "verify": classifier["build_fill_verify_js"](
            FIXTURE_CONTROLS, expected_origin=FIXTURE_ORIGIN, nonce=FIXTURE_NONCE, unstamp=False
        ),
        "remove": classifier["build_unstamp_js"](FIXTURE_NONCE),
    }
    out = (
        f"// Hermes Agent {commit[:8]}, agent/vault_login_classifier.py (MIT, see LICENSE).\n"
        "// Regenerate with scripts/vendor-vault-login.py after reviewing an upstream change.\n"
        "// Tokens are replaced only with locally validated data. No gateway script runs.\n"
    )
    controls_json = json.dumps(FIXTURE_CONTROLS)
    for key, script in templates.items():
        if not isinstance(script, str) or not script:
            raise ValueError(f"Template {key!r} did not produce a non-empty string")
        script = (
            script.replace(FIXTURE_NONCE, "@NONCE@")
            .replace(FIXTURE_ORIGIN, "@ORIGIN@")
            .replace(controls_json, "@FIELDS@")
        )
        if "@NONCE@" not in script:
            raise ValueError(f"Template {key!r} is missing @NONCE@ placeholder")
        if key in ("fill", "verify"):
            if script.count("@FIELDS@") != 1 or "@ORIGIN@" not in script:
                raise ValueError(f"Template {key!r} is missing required @FIELDS@ or @ORIGIN@ placeholder")
        for leftover in (FIXTURE_NONCE, FIXTURE_ORIGIN, '"fixture"'):
            if leftover in script:
                raise ValueError(f"Template {key!r} retained fixture literal {leftover}")
        out += "export const " + key + " = " + json.dumps(script) + "\n"
    return out


def generate(repo_dir, *, expected_commit, expected_sha256, output_path=DEFAULT_OUT):
    source, verified_commit = verify_upstream_source(
        repo_dir, expected_commit=expected_commit, expected_sha256=expected_sha256
    )
    rendered = render_templates(source, verified_commit)
    Path(output_path).write_text(rendered, encoding="utf-8")
    return Path(output_path)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path, help="Path to pinned Hermes Agent git checkout")
    parser.add_argument("--commit", required=True, help="Exact expected 40-char git commit SHA")
    parser.add_argument("--sha256", required=True, help="Exact expected 64-char SHA-256 of agent/vault_login_classifier.py")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output TypeScript file path")
    args = parser.parse_args(argv)
    generate(args.repo, expected_commit=args.commit, expected_sha256=args.sha256, output_path=args.out)


if __name__ == "__main__":
    main(sys.argv[1:])

