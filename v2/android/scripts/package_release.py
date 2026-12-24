"""Build and locally sign HQ Bot. No uploads, no credentials passed to Gradle."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
APP_ID = "com.hqbot.android"
INTERNAL_DIRECTORY = Path.home() / ".local/share/hq-bot/internal-signing"


def run(*command, output=False):
    result = subprocess.run(command, cwd=ROOT, check=True, stdout=subprocess.PIPE if output else None)
    return result.stdout


def external(path):
    """Signing material and Firebase configuration must stay outside the checkout."""
    resolved = Path(path).expanduser().resolve()
    if ROOT == resolved or ROOT in resolved.parents or any((parent / ".git").exists() for parent in resolved.parents):
        raise ValueError("Keep private configuration outside version control and the Android source tree.")
    return resolved


def firebase_resources(config, package, destination):
    # Read only an Android client file. Never stage a service-account document or
    # select another build's registration when both clients share a Firebase project.
    if not isinstance(config, dict) or not isinstance(config.get("client"), list) or \
            not isinstance(config.get("project_info"), dict) or "private_key" in config:
        raise ValueError("Expected an Android google-services.json client configuration.")
    clients = []
    for item in config["client"]:
        client = item.get("client_info") if isinstance(item, dict) else None
        android = client.get("android_client_info") if isinstance(client, dict) else None
        if isinstance(android, dict) and android.get("package_name") == package:
            clients.append(item)
    if len(clients) != 1:
        raise ValueError("Choose a Firebase Android configuration matching " + package)
    info, client = config["project_info"], clients[0]
    sender, project = info.get("project_number"), info.get("project_id")
    app_id = client["client_info"].get("mobilesdk_app_id")
    entries = client.get("api_key")
    keys = [entry.get("current_key") if isinstance(entry, dict) else None for entry in entries] \
        if isinstance(entries, list) else []
    if not (all(isinstance(value, str) for value in [sender, project, app_id, *keys]) and
            re.fullmatch(r"[0-9]{4,24}", sender) and re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project)
            and re.fullmatch(r"1:" + sender + r":android:[0-9a-f]+", app_id) and len(keys) == 1
            and re.fullmatch(r"[A-Za-z0-9_-]{20,160}", keys[0])):
        raise ValueError("Check the Firebase project, app registration and API key.")
    fields = {"google_app_id": app_id, "gcm_defaultSenderId": sender, "google_api_key": keys[0],
              "project_id": project}
    values = ET.Element("resources")
    for name, value in fields.items():
        ET.SubElement(values, "string", name=name, translatable="false").text = value
    (destination / "values").mkdir(parents=True)
    ET.ElementTree(values).write(destination / "values/hq_firebase.xml", encoding="utf-8")
    # The Firebase SDK looks up these names at runtime, including in minified builds.
    (destination / "raw").mkdir()
    keep = ",".join("@string/" + name for name in fields)
    (destination / "raw/hq_firebase_keep.xml").write_text(
        '<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="' + keep + '"/>\n')


def internal_signer():
    # Separate identity for sideloaded QA. Never create, rotate or replace a production key.
    path = external(INTERNAL_DIRECTORY)
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_mode & 0o077:
        raise ValueError("The internal signing directory must be private.")
    store, password, alias = path / "internal.p12", path / "internal.pass", "hq-internal"
    if not store.exists() and not password.exists():
        with password.open("x") as output:
            output.write(secrets.token_urlsafe(48) + "\n")
        run("keytool", "-genkeypair", "-alias", alias, "-keyalg", "RSA", "-keysize", "3072",
            "-dname", "CN=HQ Bot Internal QA", "-validity", "10000", "-storetype", "PKCS12",
            "-keystore", store, "-storepass:file", password, "-noprompt")
    return store, password, alias, password


def release_signer():
    required = ["HQ_ANDROID_KEYSTORE", "HQ_ANDROID_STORE_PASS_FILE", "HQ_ANDROID_KEY_ALIAS"]
    if not all(os.environ.get(item) for item in required):
        raise ValueError("Release signing needs " + ", ".join(required))
    store = external(os.environ[required[0]])
    password = external(os.environ[required[1]])
    if INTERNAL_DIRECTORY.resolve() in store.parents:
        raise ValueError("The internal test identity cannot sign a production release.")
    alias = os.environ[required[2]]
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", alias):
        raise ValueError("Invalid signing alias.")
    return store, password, alias, external(os.environ.get("HQ_ANDROID_KEY_PASS_FILE", password))


def verify_signing_files(*files):
    for private in files:
        if not private.is_file() or private.stat().st_mode & 0o077 or private.stat().st_size == 0:
            raise ValueError("The signing files must be nonempty and private to their owner.")


def verify_manifest(info, name, code, version):
    expected = f"package: name='{name}' versionCode='{code}' versionName='{version}'"
    if (not info.startswith(expected) or "application-debuggable" in info or
            "sdkVersion:'26'" not in info.splitlines() or "targetSdkVersion:'36'" not in info.splitlines()):
        raise ValueError("Unexpected release manifest.")


def package(args):
    production = args.variant == "release"
    name = APP_ID if production else APP_ID + ".internal"
    if not 1 <= args.code <= 2100000000 or not re.fullmatch(r"[0-9][A-Za-z0-9_.-]{0,63}", args.version):
        raise ValueError("Check the app version.")
    store, password, alias, key_password = release_signer() if production else internal_signer()
    verify_signing_files(store, password, key_password)
    sdk = Path(os.environ["ANDROID_HOME"]) / "build-tools/35.0.0"
    cert = run("keytool", "-exportcert", "-keystore", store, "-alias", alias,
               "-storepass:file", password, output=True)
    fingerprint = hashlib.sha256(cert).hexdigest()
    pinned = os.environ.get("HQ_ANDROID_CERT_SHA256", "") if production else ""
    if pinned and pinned.replace(":", "").lower() != fingerprint:
        raise ValueError("The signing certificate does not match HQ_ANDROID_CERT_SHA256.")
    variant = args.variant.capitalize()
    task = [args.gradle, "--max-workers=" + str(args.workers), "--console=plain",
            "-PhqVersionCode=" + str(args.code), "-PhqVersionName=" + args.version,
            ":app:assemble" + variant, ":app:bundle" + variant]
    if args.offline:
        task.append("--offline")
    output = ROOT / "build/distributions" / args.variant
    output.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=output) as working:
        scratch = Path(working)
        if args.firebase:
            client = json.loads(external(args.firebase).read_text())
            firebase_resources(client, name, scratch / "firebase")
            task.extend(["-PhqFirebase=true", "-PhqFirebaseRes=" + str(scratch / "firebase")])
        else:
            task.append("-PhqFirebase=false")
        run(*task)
        built = ROOT / "app/build/outputs"
        source = built / "apk" / args.variant / ("app-" + args.variant + "-unsigned.apk")
        bundle = built / "bundle" / args.variant / ("app-" + args.variant + ".aab")
        apk = scratch / ("HQ-Bot-" + args.variant + ".apk")
        aab = apk.with_suffix(".aab")
        info = run(sdk / "aapt", "dump", "badging", source, output=True).decode()
        version = args.version if production else args.version + "-internal"
        verify_manifest(info, name, args.code, version)
        # apksigner reads repeated file references as successive lines.
        distinct_key = [] if password.samefile(key_password) else ["--key-pass", "file:" + str(key_password)]
        run(sdk / "apksigner", "sign", "--ks", store, "--ks-key-alias", alias,
            "--ks-pass", "file:" + str(password), *distinct_key,
            "--out", apk, source)
        result = run(sdk / "apksigner", "verify", "--print-certs", apk, output=True).decode()
        if "Signer #1 certificate SHA-256 digest: " + fingerprint not in result:
            raise ValueError("Unexpected APK signer.")
        run(sdk / "zipalign", "-c", "-P", "16", "4", apk)
        run("jarsigner", "-keystore", store, "-storepass:file", password,
            *([] if not distinct_key else ["-keypass:file", key_password]),
            "-signedjar", aab, bundle, alias)
        run("jarsigner", "-verify", "-strict", "-keystore", store, "-storepass:file", password, aab, alias)
        checks = {item.name: hashlib.sha256(item.read_bytes()).hexdigest() for item in (apk, aab)}
        manifest = scratch / "build.json"
        manifest.write_text(json.dumps(dict(applicationId=name, code=args.code, version=version,
            firebase=bool(args.firebase), certificateSha256=fingerprint, sha256=checks), indent=2) + "\n")
        for artifact in (apk, aab, manifest):
            os.replace(artifact, output / artifact.name)
    print("Verified", name, "in", output)


if __name__ == "__main__":
    os.umask(0o077)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("variant", choices=["internal", "release"])
    cli.add_argument("--code", type=int, required=True)
    cli.add_argument("--version", required=True)
    cli.add_argument("--firebase", help="Path to the matching Android google-services.json")
    cli.add_argument("--gradle", default=str(ROOT / "gradlew"))
    cli.add_argument("--offline", action="store_true")
    cli.add_argument("--workers", type=int, default=4)
    try:
        package(cli.parse_args())
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        cli.exit(1, f"Package step failed. {error}\n")
