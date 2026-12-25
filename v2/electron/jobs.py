"""Profile-local scheduled job actions missing from the gateway's cron.manage projection."""
import asyncio
import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys

FIELDS = {"name": 150, "prompt": 64000, "schedule": 256, "deliver": 256, "model": 256, "provider": 256}


class Refusal(Exception):
    pass


def require(ok, message="Choose a valid job."):
    if not ok:
        raise Refusal(message)


def safe(text):
    from agent.redact import redact_sensitive_text
    return redact_sensitive_text(str(text or ""), force=True, redact_url_credentials=True)


def clean_fields(fields, creating):
    require(isinstance(fields, dict) and fields and set(fields) <= FIELDS.keys())
    for key, value in fields.items():
        require(isinstance(value, str) and len(value) <= FIELDS[key] and "\0" not in value,
                "A job field is invalid or too long.")
        require(value == safe(value), "Remove credentials from the scheduled job before saving.")
        if key not in ("model", "provider"):
            require(value.strip(), "A required field is empty.")
    if creating:
        require(all(fields.get(k) for k in ("schedule", "prompt", "name", "deliver")))
    return fields


def expose(job):
    projected = {k: str(job.get(k) or "") for k in FIELDS}
    schedule = job.get("schedule")
    if isinstance(schedule, dict):
        projected["schedule"] = (schedule.get("expr") or schedule.get("run_at") or
                                 schedule.get("display") or job.get("schedule_display") or "")
    require(all(safe(v) == v for v in projected.values()),
            "Use Hermes to edit this job. It may contain credentials.")
    require(all(len(v) <= FIELDS[k] for k, v in projected.items()), "This job needs the full Hermes editor.")
    return projected


def version(job):
    # Ignore scheduler timestamps. Include the original schedule, model endpoint
    # and repeat state so edits never silently replace a stale definition.
    keys = [*FIELDS, "skills", "skill", "script", "base_url", "repeat", "timezone", "created_at",
            "no_agent", "monitor_script", "monitor_url", "interpreter", "context_from", "enabled_toolsets",
            "failure_deliver", "workdir", "fallback_providers", "catch_up", "grace_minutes", "wrap_response", "jitter_seconds"]
    raw = json.dumps({k: job.get(k) for k in keys}, sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest()


def run_version(job):
    # Repeating jobs must keep working after a successful execution. Ignore
    # dispatch counters while binding to the entire saved job definition.
    repeat = job.get("repeat")
    if isinstance(repeat, dict):
        job = {**job, "repeat": {k: v for k, v in repeat.items() if k != "completed"}}
    return version(job)


def digest(row):
    return hashlib.sha256(json.dumps(row, sort_keys=True, default=str).encode()).hexdigest()


def static_catalog(root):
    # Loading cron as a package starts the scheduler's dependency bootstrap.
    # The installed built-in catalog is a self-contained, stdlib-only module.
    spec = importlib.util.spec_from_file_location("_hq_blueprints", root / "cron" / "blueprint_catalog.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def builtins(module):
    # Static templates do not need plugin discovery or profile configuration.
    # Return the delivery options known to exist until the scoped catalog loads.
    templates = []
    for template in module.CATALOG[:100]:
        row = module.blueprint_form_schema(template)
        row["revision"] = "builtin:" + digest(template)
        for slot in row["fields"]:
            slot["default"] = "" if slot.get("default") is None else str(slot["default"])
            if slot["name"] == "deliver":
                slot["options"] = ["origin", "local"]
                if slot["default"] not in slot["options"]:
                    slot["default"] = "local"
        templates.append(row)
    return {"blueprints": templates}


def fill(req, profile, cron, module=None):
    if module is None:
        from cron import blueprint_catalog as module
    key = req.get("key")
    if str(req.get("revision", "")).startswith("builtin:"):
        blueprint = next((b for b in module.CATALOG if b.key == key), None)
        revision = "builtin:" + digest(blueprint)
    else:
        require(cron is not None)
        current = next((b for b in cron._blueprint_catalog_sync(profile)[:100] if b["key"] == key), None)
        require(current is not None, "This blueprint is no longer available.")
        revision = digest(current)
        blueprint = cron._blueprint_for_profile(key, profile)
    require("revision" not in req or req.get("revision") == revision,
            "This blueprint changed. Reopen Jobs to review the current template.")
    require(blueprint is not None, "This blueprint is no longer available.")
    values = req.get("values")
    require(isinstance(values, dict) and all(isinstance(v, str) and len(v) <= 4000 for v in values.values()))
    try:
        spec = module.fill_blueprint(blueprint, values)
    except module.BlueprintFillError as e:
        raise Refusal(safe(e)[:300])
    return {"job": expose(spec), "skills": spec.get("skills", []),
            "review": {"key": key, "values": values, "revision": revision}}


def catalog(profile, cron):
    targets = asyncio.run(cron.get_cron_delivery_targets(profile))["targets"]
    known = [row for row in targets if re.fullmatch(r"(?:bot-chat:)?[a-zA-Z0-9_-]{1,128}", str(row.get("id", "")))]
    options = [[row["id"], safe(row.get("name") or row["id"])] for row in known if row.get("home_target_set")]
    needs_home = [[row["id"], safe(row.get("name") or row["id"])[:256]] for row in known if row.get("home_target_set") is False]
    templates = []
    for row in cron._blueprint_catalog_sync(profile)[:100]:
        fields = [{"name": f["name"], "label": safe(f["label"]), "type": f.get("type"),
                   "default": safe(f.get("default")), "options": [safe(v) for v in f.get("options", [])],
                   "optional": bool(f.get("optional")), "strict": bool(f.get("strict"))}
                  for f in row["fields"] if f.get("name") and f.get("label")]
        templates.append({"key": row["key"], "revision": digest(row), "title": safe(row["title"]),
                          "description": safe(row.get("description")), "fields": fields})
    return {"blueprints": templates, "targets": options, "needsHome": needs_home}


def history(req, profile, job_id, home, cron):
    # Only exact IDs from this store can enter here. The dashboard API can
    # also take a human-readable name, which is ambiguous across profiles.
    if (home / "state.db").is_file():
        items = cron._list_cron_job_runs_sync(job_id, profile, 100)["runs"]
    else:
        # A new profile or a script-only schedule may have no chat database.
        with cron._owner_home_scope(profile):
            job = cron._call_cron_for_profile(profile, "get_job", job_id)
            docs, attempts = cron._list_cron_output_runs(job, job_id, profile, 100)
            items = cron._reconcile_cron_runs([], docs, attempts, job_id, 100)
    runs = []
    for item in items:
        require(item.get("profile", profile) == profile)
        rid = item.get("id") or item.get("session_id")
        if not rid:
            continue
        output = rid.startswith("cron_output:") or item.get("source") == "cron_output"
        prefix = "cron_output:" + job_id + ":"
        stamp = rid[len(prefix):] if rid.startswith(prefix) else ""
        readable = bool(output and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}", stamp))
        if req["action"] == "output" and rid == req.get("run"):
            require(readable, "This run has no saved output.")
            path = home / "cron" / "output" / job_id / (stamp + ".md")
            require(path.resolve() == path and path.is_file(), "The saved output is no longer available.")
            with path.open("rb") as f:
                data = f.read(512001)
            return {"output": safe(data[:512000].decode("utf8", "replace")) +
                    ("\n\nPreview shortened." if len(data) > 512000 else "")}
        outcome = item.get("execution_outcome") or {}
        delivery = outcome.get("delivery_outcome")
        runs.append({"id": rid, "started": float(item.get("started_at") or 0),
                     "title": safe(item.get("title"))[:300], "preview": safe(item.get("preview"))[:700],
                     "session": not output, "output": readable,
                     "state": "Running" if item.get("is_active") else "Archived" if item.get("archived")
                     else {"failed": "Failed", "cancelled": "Cancelled"}.get(outcome.get("status"), ""),
                     **({"delivery": delivery} if delivery in ("failed", "unknown", "unverified", "queued") else {})})
    require(req["action"] == "runs", "That run is no longer available.")
    return {"runs": runs}


def restore_pause(store, profile, job):
    changed = "Could not confirm the schedule is still paused. Check this job in Jobs now."
    job_id = job["id"]
    try:
        current = store._call_cron_for_profile(profile, "get_job", job_id)
        if current is None or current.get("state") in ("completed", "expired"):
            return  # An exhausted one-shot can remove itself.
        require(current.get("id") == job_id and current.get("profile") == job.get("profile")
                and run_version(current) == run_version(job), changed)
        if current.get("enabled") is False and current.get("state") == "paused":
            return
        store._mutate_cron_for_profile(profile, "pause_job", job_id, job.get("paused_reason"))
        current = store._call_cron_for_profile(profile, "get_job", job_id)
        require(current and current.get("enabled") is False and current.get("state") == "paused", changed)
    except Exception:
        raise Refusal(changed)


def run_once(store, profile, home, job, again=False):
    # A sessions-only gateway accepts manual runs but has no scheduled tick.
    # Use the dashboard's claim verb first. Only queue if no request was sent.
    job_id = job["id"]
    # A finished job is run again only when asked. It has no schedule left to pause.
    paused = not again and (job.get("enabled") is False or job.get("state") == "paused")
    ask = getattr(store, "_ask_gateway_cron_checked", None)
    uncertain = "Could not confirm the run. Check Jobs and run history before trying again."
    if callable(ask):
        reached = True  # A transport exception may happen after dispatch.
        try:
            reply, reached = ask(profile, home, "cron-run-now",
                                 {"job_id": job_id, "home": str(home), "force": paused or again})
            if reached:
                require(reply and reply[0] in (200, 202) and reply[1].get("claimed") is True
                        and reply[1].get("job_id") == job_id, uncertain)
                return {"id": job_id, "dispatch": "claimed"}
        except Exception:
            raise Refusal(uncertain)
        finally:
            # A forced claim resumes the schedule. Restore it even on a lost
            # reply, never on a different job, and never by re-firing.
            if paused and reached:
                restore_pause(store, profile, job)
    require(not paused, "Start the Hermes gateway to run this job once while keeping its schedule paused.")
    queued = store._mutate_cron_for_profile(profile, "trigger_job", job_id)
    require(queued, "The scheduler did not queue the job.")
    return {"id": job_id, "dispatch": "queued"}


def handle(req, root, home):
    sys.path.insert(0, str(root))
    if req["action"] == "builtins":
        os.environ["HERMES_HOME"] = str(home)
        return builtins(static_catalog(root))
    import hermes_bootstrap
    os.environ["HERMES_HOME"] = str(home)
    if req["action"] == "blueprint" and str(req.get("revision", "")).startswith("builtin:"):
        return fill(req, req["profile"], None, static_catalog(root))
    from hermes_cli import web_server_cron as store
    from hermes_cli.web_routers import cron
    from hermes_cli.web_models import CronJobCreate

    action = req["action"]
    profile, resolved = store._cron_profile_home(req["profile"])
    require(resolved.resolve() == home and profile == req["profile"], "Select the job’s original Bot.")
    if action == "catalog":
        return catalog(profile, cron)
    if action == "blueprint":
        return fill(req, profile, cron)
    if action == "create":
        if req.get("review"):
            checked = fill(req["review"], profile, cron)
            require(req.get("skills", []) == checked["skills"], "Review the updated blueprint again.")
        fields = clean_fields(req.get("fields"), True)
        skills = req.get("skills", [])
        require(isinstance(skills, list) and len(skills) <= 100 and
                all(isinstance(s, str) and 0 < len(s) <= 256 for s in skills))
        created = store._create_cron_job_sync(CronJobCreate(**fields, skills=skills), profile)
        return {"id": created["id"]}

    def task_runner(row):
        name = str(row.get("name") or "").strip().removesuffix(" (Hermes HQ)")
        return name in ("Task prep", "Task check", "Task ideas", "Goal check-in") and str(
            row.get("prompt") or row.get("prompt_preview") or "").lstrip().startswith(
            ("Work through Tasks prep.", "Find task ideas for the user.", "Run your goals' weekly check-in."))

    if action == "choices":
        jobs = store._call_cron_for_profile(profile, "list_jobs", True)
        choices = [{"id": row["id"], "name": safe(row.get("name") or row["id"])[:150],
                    "revision": run_version(row)} for row in jobs
                   if not task_runner(row) and row.get("profile") == profile and isinstance(row.get("id"), str) and
                   re.fullmatch(r"[\w.-]{1,150}", row["id"]) and row["id"] not in (".", "..", "unknown")]
        return {"choices": choices[:200]}

    job_id = req.get("id")
    require(isinstance(job_id, str) and re.fullmatch(r"[\w.-]{1,150}", job_id)
            and job_id not in (".", "..", "unknown"))
    job = store._call_cron_for_profile(profile, "get_job", job_id)
    require(job and job.get("id") == job_id, "This job no longer exists for the selected Bot.")
    if action == "get":
        skills = job.get("skills") or ([job["skill"]] if job.get("skill") else [])
        fallbacks = [{"provider": safe(item.get("provider")), "model": safe(item.get("model"))}
                     for item in (job.get("fallback_providers") or []) if isinstance(item, dict) and item.get("model")]
        return {"id": job_id, "revision": version(job), "job": expose(job),
                "scriptOnly": bool(job.get("no_agent")),
                "hasScript": bool(job.get("script") or job.get("monitor_script") or job.get("monitor_url")),
                "skills": [safe(skill)[:256] for skill in skills if isinstance(skill, str)][:100],
                "timezone": safe(job.get("timezone"))[:100], "fallbacks": fallbacks,
                "canFallback": "fallback_providers" in getattr(cron, "_DASHBOARD_UPDATABLE_FIELDS", ())}
    if action == "run":
        require("expected" not in req or req["expected"] == run_version(job),
                "This schedule changed. Choose the job again.")
        require(not job.get("manual_run_at") and job.get("state") != "running", "A run has already been requested. Refresh to check its status.")
        done = job.get("state") in ("completed", "expired")
        require(not done or req.get("again") is True, "This job has finished. Check Jobs.")
        return run_once(store, profile, home, job, done)
    if action in ("runs", "output"):
        return history(req, profile, job_id, home, cron)
    require(action == "update" and req.get("expected") == version(job),
            "This job changed elsewhere. Reopen it before saving.")
    fields = req.get("fields")
    if fields or "fallback" not in req:
        fields = clean_fields(fields, False)
    else:
        fields = {}
    require(not job.get("no_agent") or set(fields) <= {"name", "schedule", "deliver"} and "fallback" not in req,
            "Script-only jobs use their existing script instead of a model or instructions.")
    if "fallback" in req:
        value = req["fallback"]
        require("fallback_providers" in getattr(cron, "_DASHBOARD_UPDATABLE_FIELDS", ()),
                "This scheduler does not support a fallback model for one job.")
        if value is not None:
            value = clean_fields(value, False)
            require(set(value) == {"provider", "model"} and all(v.strip() for v in value.values()))
        fields["fallback_providers"] = None if value is None else [value]
    updates = cron._normalize_dashboard_cron_updates(fields, home)
    store._keep_zero_tool_allowlist(updates, job)
    effective = {**job, **updates}
    if "prompt" in updates:
        store._validate_dashboard_cron_effective_job(effective)
    store._validate_dashboard_cron_security(profile, effective, updates)
    require(store._mutate_cron_for_profile(profile, "update_job", job_id, updates),
            "The job could not be saved. Refresh and try again.")
    return {"id": job_id}


if __name__ == "__main__":
    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = handle(json.load(sys.stdin), Path(sys.argv[1]), Path(sys.argv[2]))
        print(json.dumps({"ok": True, "value": result}))
    except Refusal as error:
        print(json.dumps({"ok": False, "reason": str(error)}))
    except Exception:
        print(json.dumps({"ok": False, "reason": "Hermes could not complete this job request. Check the schedule, delivery and installed Hermes version."}))
