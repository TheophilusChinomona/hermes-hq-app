"""Copy only the reviewed login templates. Run against a pinned Hermes source tree."""
import json
from pathlib import Path
from runpy import run_path
import sys

source = Path(sys.argv[1]) / "agent" / "vault_login_classifier.py"
classifier = run_path(str(source))
origin = "https://login.example.test"
nonce = "8a3e74b1031f82de"
controls = [{"index": 42, "token": "current-password", "value": "fixture"}]
templates = {
    "inspect": classifier["build_inspection_js"](nonce),
    "fill": classifier["build_fill_js"](controls, expected_origin=origin, nonce=nonce),
    "verify": classifier["build_fill_verify_js"](controls, expected_origin=origin, nonce=nonce, unstamp=False),
    "remove": classifier["build_unstamp_js"](nonce),
}
out = """// Hermes Agent a6a70598, agent/vault_login_classifier.py (MIT, see LICENSE).
// Regenerate with scripts/vendor-vault-login.py after reviewing an upstream change.
// Tokens are replaced only with locally validated data. No gateway script runs.
"""
for key, script in templates.items():
    script = script.replace(nonce, "@NONCE@").replace(origin, "@ORIGIN@").replace(json.dumps(controls), "@FIELDS@")
    if key in ("fill", "verify"):
        assert script.count("@FIELDS@") == 1 and "@ORIGIN@" in script and "@NONCE@" in script
    out += "export const " + key + " = " + json.dumps(script) + "\n"
Path("vendor/hermes/vault-login.generated.ts").write_text(out)

