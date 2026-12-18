"""Check optional Hermes settings with local providers in a throwaway profile."""

import argparse
import contextlib
import io
from pathlib import Path
import runpy
import socket
import subprocess
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[3]
PROVIDERS = {
    "books": """from agent.memory_provider import MemoryProvider

class Books(MemoryProvider):
    name = "books"
    def is_available(self): return True
    def initialize(self, session_id, **kwargs): self.session_id = session_id
    def get_tool_schemas(self): return []


def register(ctx):
    ctx.register_memory_provider(Books())
""",
    "indexcards": """from agent.context_engine import ContextEngine

class Notes(ContextEngine):
    name = "indexcards"
    def update_from_response(self, usage): self.tokens = usage["total_tokens"]
    def should_compress(self, prompt_tokens=None): return self.tokens > 12
    def compress(self, messages, *args, **kwargs): return messages[-1:]


def register(ctx):
    ctx.register_context_engine(Notes())
""",
    "fixtureterminal": """from agent.terminal_env_provider import TerminalEnvironmentProvider

class Terminal(TerminalEnvironmentProvider):
    name = "singularity"
    def is_available(self): return True
    def create_environment(self, *args, **kwargs):
        raise AssertionError("Configuration must never launch a container")


def register(ctx):
    ctx.register_terminal_environment_provider(Terminal())
""",
}

EXPECTED = {
    "memory.provider": "books",
    "context.engine": "indexcards",
    "terminal.backend": "singularity",
    "terminal.singularity_image": "Library shelf.sif",
}


def check_toolsets(mode):
    # Desktop gateway sessions inherit the CLI checklist, with client-only tools
    # added at session creation. A zero-tool selection must remain empty.
    from hermes_cli.config import load_config, save_config
    from hermes_cli.tools_config import _current_platform_tools, _save_platform_tools
    from tui_gateway.server import _load_enabled_toolsets
    from tools.toolsets import validate_toolset

    config = load_config()
    if mode == "enable":
        _save_platform_tools(config, "telegram", {"todo"})
        _save_platform_tools(config, "cli", {"memory", "todo"})
        save_config(config)
        return
    assert config["platform_toolsets"]["telegram"] == ["todo"]
    assert not validate_toolset("not-installed-fixture")
    active = _load_enabled_toolsets("desktop")
    assert active is not None
    if mode in ("restart", "restore"):
        for enabled in (_current_platform_tools(config, "cli"), set(active)):
            assert {"memory", "todo"} <= enabled
            assert not enabled.intersection({"browser", "web", "terminal", "not-installed-fixture"})
        if mode == "restart":
            _save_platform_tools(config, "cli", set())
            save_config(config)
        else:
            print("Restored the desktop checklist after a restart, with the second platform unchanged.")
    elif mode == "empty":
        assert config["platform_toolsets"]["cli"] == []
        assert not _current_platform_tools(config, "cli") and active == []
        _save_platform_tools(config, "cli", {"memory", "todo"})
        save_config(config)
        print("The desktop runtime honored a saved empty toolset list after relaunch.")


def worker(gateway, mode):
    root = Path.home().resolve()
    if root != Path.cwd().resolve() or not root.name.startswith("hq-optional-settings-"):
        raise RuntimeError("A disposable settings home is required")

    def offline(*args, **kwargs):
        raise OSError("The optional settings check is offline")

    socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = offline
    home = root / ".hermes"
    if mode == "enable":
        for name, source in PROVIDERS.items():
            path = home / "plugins" / name
            path.mkdir(parents=True)
            (path / "plugin.yaml").write_text(f"name: {name}\nversion: '1.0'\ndescription: Fixture\n", encoding="utf8")
            (path / "__init__.py").write_text(source, encoding="utf8")
        (home / "config.yaml").write_text("plugins:\n  enabled: [fixtureterminal]\n", encoding="utf8")
    elif mode == "remove":
        (home / "plugins" / "fixtureterminal").rename(root / "unavailable")

    agent = runpy.run_path(str(ROOT / "electron/agent.py"))

    def call(op="agentConfig", **payload):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return agent["run"](payload, gateway, home, op)

    snapshot = call()
    if mode != "remove":
        check_toolsets(mode)
        if mode in ("empty", "restore"):
            return
        # The setup command may have replaced the settings revision.
        snapshot = call()
    fields = {row["key"]: row for row in snapshot["fields"] if row["key"] in EXPECTED}
    if mode == "remove":
        if "terminal.singularity_image" in fields:
            raise RuntimeError("A missing provider still offers its image setting")
        before = (home / "config.yaml").read_bytes()
        try:
            call("agentUpdate", revision=snapshot["revision"], changes={"terminal.singularity_image": "wrong.sif"})
        except agent["Refusal"] as error:
            if "unavailable" not in str(error):
                raise
        else:
            raise RuntimeError("Unsupported setting accepted")
        assert before == (home / "config.yaml").read_bytes()
        assert b"Library shelf.sif" in before
        print("The absent backend rejected the edit and preserved its previous image.")
        return
    for key, expected in EXPECTED.items():
        row = fields.get(key)
        if not row or row.get("disabled") or expected not in row.get("options", [expected]):
            raise RuntimeError(f"Missing provider setting {key} or option {expected}: {row}")
    if mode == "enable":
        call("agentUpdate", revision=snapshot["revision"], changes=EXPECTED)
        print("Selected the fixture memory, context and terminal providers and saved their settings.")
        return
    assert {k: v.get("value") for k, v in fields.items()} == EXPECTED
    from plugins.memory import load_memory_provider
    from plugins.context_engine import load_context_engine
    from agent.terminal_env_registry import list_providers
    from hermes_cli.config import load_config

    settings = load_config()
    provider = load_memory_provider(settings["memory"]["provider"])
    provider.initialize("fictional")
    assert provider.session_id == "fictional"
    engine = load_context_engine(settings["context"]["engine"])
    engine.update_from_response({"total_tokens": 19})
    assert engine.should_compress() and engine.compress(["one", "two"]) == ["two"]
    assert any(p.name == settings["terminal"]["backend"] for p in list_providers())
    assert settings["terminal"]["singularity_image"] == "Library shelf.sif"
    print("A new process loaded both selected providers, exercised their hooks and found the saved terminal image.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway", type=Path, required=True)
    parser.add_argument("--worker", choices=["enable", "restart", "empty", "restore", "remove"], help=argparse.SUPPRESS)
    args = parser.parse_args()
    checkout = args.gateway.expanduser().resolve()
    if args.worker:
        worker(checkout, args.worker)
        return
    with TemporaryDirectory(prefix="hq-optional-settings-") as tmp:
        env = {"HOME": tmp, "TMPDIR": tmp, "PATH": "/usr/bin:/bin:/opt/homebrew/bin",
               "LANG": "en_US.UTF-8", "HERMES_DISABLE_LAZY_INSTALLS": "1"}
        for step in ("enable", "restart", "empty", "restore", "remove"):
            subprocess.run([checkout / "venv/bin/python", "-IB", Path(__file__).resolve(),
                            "--gateway", checkout, "--worker", step], env=env, cwd=tmp, check=True)


if __name__ == "__main__":
    main()
