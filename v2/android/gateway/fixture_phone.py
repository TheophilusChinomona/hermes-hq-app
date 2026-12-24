"""Disposable builds and loopback TLS for Android gateway tests only."""
from datetime import datetime, timedelta, timezone
import ipaddress
import os
import re
from pathlib import Path
import shutil
import ssl
import subprocess
import time
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

ANDROID = Path(__file__).resolve().parents[1]
TEST_AVD = os.environ.get("HQ_TEST_AVD", "")
if TEST_AVD:
    if not re.fullmatch(r"HQTest_[0-9a-f]{16}", TEST_AVD):
        raise RuntimeError("Use scripts/emulator_test.py to select the test device.")
    serial, port = os.environ["ANDROID_SERIAL"], os.environ["ANDROID_ADB_SERVER_PORT"]
    if (not re.fullmatch(r"emulator-[0-9]+", serial) or not 15110 <= int(port) < 15122
            or os.environ.get("ADB_SERVER_SOCKET") != "tcp:localhost:" + port):
        raise RuntimeError("A dedicated ADB server is required.")
    ADB = [str(Path(os.environ["ANDROID_HOME"]) / "platform-tools/adb"), "-P", port, "-s", serial]
else:
    WORKER = Path(os.environ["HQ_ANDROID_ROOT"])
    ADB = [str(WORKER / "run-isolated.sh"), "adb", "-P", "15037", "-s", "emulator-5664"]


def verify_device():
    if not TEST_AVD:
        subprocess.run([str(WORKER / "phone.sh"), "start"], check=True)
    expected = TEST_AVD or "HQBot_Fictional_API35_arm64"
    if adb("emu", "avd", "name").splitlines() != [expected, "OK"]:
        raise RuntimeError("Unexpected test device")


def adb(*args, check=True):
    result = subprocess.run(ADB + list(args), capture_output=True, text=True, timeout=120)
    if check and result.returncode:
        raise RuntimeError((result.stdout + result.stderr)[:800])
    return result.stdout.strip()


def until(predicate, timeout=20):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = predicate()
        if value:
            return value
        time.sleep(0.35)
    raise AssertionError("Timed out waiting for " + predicate.__name__)


def loopback_tls(root):
    # Pin a single-use, loopback-only certificate in the separate fixture application.
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "HQ Android test")])
    now = datetime.now(timezone.utc)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "HQ Android fixture root")])
    ca = (x509.CertificateBuilder().subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key())
          .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(hours=24))
          .not_valid_after(now + timedelta(hours=24))
          .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
          .sign(ca_key, hashes.SHA256()))
    (root / "fixture-root.pem").write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(ca_name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(hours=24))
            .not_valid_after(now + timedelta(hours=24))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("10.0.2.2"))]), False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
            .sign(ca_key, hashes.SHA256()))
    (root / "fixture.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (root / "fixture.key").write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(root / "fixture.pem", root / "fixture.key")
    return context


def fixture_project(root, name):
    if name not in ("inboxfixture", "nativefixture"):
        raise ValueError("Unknown test package")
    copy = root / "android"
    copy.mkdir()
    for filename in ["build.gradle.kts", "settings.gradle.kts", "gradle.properties"]:
        shutil.copyfile(ANDROID / filename, copy / filename)
    ignored = shutil.ignore_patterns("build", ".gradle", "test", "androidTest", "local.properties",
                                    "*.jks", "*.keystore", "*.pass", "*.p12", "*.pfx", "google-services.json")

    def exclude(path, files):
        # A device fixture must never inherit a locally provisioned Firebase client.
        additional = {"res"} if Path(path) == ANDROID / "app/src/fcm" else set()
        return ignored(path, files) | additional

    shutil.copytree(ANDROID / "app", copy / "app", ignore=exclude)
    build_file = copy / "app/build.gradle.kts"
    build_file.write_text(build_file.read_text().replace('applicationIdSuffix = ".debug"', f'applicationIdSuffix = ".{name}"'))
    assert f'applicationIdSuffix = ".{name}"' in build_file.read_text()
    app = copy / "app/src/main"
    (app / "res/raw").mkdir(exist_ok=True)
    shutil.copyfile(root / "fixture-root.pem", app / "res/raw/fixture_tls.pem")
    network = app / "res/xml/hq_network.xml"
    network.write_text(network.read_text().replace("</network-security-config>", """
    <domain-config cleartextTrafficPermitted="false">
        <domain includeSubdomains="false">10.0.2.2</domain>
        <trust-anchors><certificates src="@raw/fixture_tls"/></trust-anchors>
    </domain-config></network-security-config>"""))
    return copy
