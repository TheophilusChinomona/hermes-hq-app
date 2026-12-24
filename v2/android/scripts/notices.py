"""Generate an offline license directory from the resolved Android runtime artifacts.
From android run ./gradlew -I scripts/notice-inventory.gradle :app:writeHqNoticeInventory
then python3 scripts/notices.py. With -PhqFirebase=true the inventory creates a separate catalog. Never include dependency cache paths in packaged data.
"""
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from urllib.parse import urlparse
from xml.etree import ElementTree
import zipfile

APP = Path(__file__).resolve().parents[1] / "app"
OUT = APP / "src/main/assets/notices"
# Upstream files checked in under their digest. Update alongside dependency versions.
APACHE = "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"  # https://www.apache.org/licenses/LICENSE-2.0.txt
DESUGAR = "4b9abebc4338048a7c2dc184e9f800deb349366bdf28eb23c2677a77b4c87726"  # https://github.com/google/desugar_jdk_libs/blob/master/LICENSE
# https://webrtc.googlesource.com/src/+/refs/branch-heads/7871/{LICENSE,PATENTS}
# https://github.com/webrtc-sdk/android/blob/v150.7871.10/LICENSE
WEBRTC = ["ab00a482b6a3902e40211b43c5d0441962ea99b6cc7c25c0f243fa270b78d482",
          "01462e2068d1a04c2274f3389773014c14ed9bc3446b28303543bd3e3c064145",
          "e6b282fe6c0fb353928923470457f31b44cbab203effd60c0cde4a5bb96c8aec"]
NOTICE = re.compile(r"(?i)^(?:license|licence|notice|copyright|copying)(?:[-_.][a-z0-9_.-]+)?$")


def texts(archive, nested=False):
    with zipfile.ZipFile(archive) as source:
        for member in source.infolist():
            if not nested and member.filename == "classes.jar":
                yield from texts(io.BytesIO(source.read(member)), True)
                continue
            if (member.is_dir() or not NOTICE.fullmatch(member.filename.split("/")[-1])
                    or member.filename.lower().endswith((".class", ".kotlin_module", ".dex", ".properties"))
                    or not 64 < member.file_size < 1024 * 1024):
                continue
            data = source.read(member)
            if b"\x00" in data:
                continue
            text = data.decode("utf-8-sig").strip("\r\n")
            yield ("\n".join(s.rstrip() for s in text.splitlines()) + "\n").encode()


def metadata(path):
    if not path:
        return "", "", ""
    raw = path.read_bytes()
    if b"<!DOCTYPE" in raw.upper():
        raise ValueError("Unexpected POM")
    pom = ElementTree.fromstring(raw)
    title, url = [(pom.findtext("{*}" + key) or "").strip() for key in ["name", "url"]]
    names = [i.text.strip() for i in pom.findall("{*}licenses/{*}license/{*}name") if i.text]
    if not urlparse(url).hostname or "$" in url or not url.startswith("https://"):
        url = ""
    if names == ["Android Software Development Kit License"]:
        url = pom.findtext("{*}licenses/{*}license/{*}url")
        if url != "https://developer.android.com/studio/terms.html":
            raise ValueError("Review SDK terms link")
    return title if "$" not in title else "", url, ", ".join(names)


def main():
    rows = (APP / "build/notices/artifacts.tsv").read_text().splitlines()
    firebase = any(row.startswith("com.google.firebase\tfirebase-messaging\t") for row in rows)
    output = APP / "src/fcm/assets/notices" if firebase else OUT
    cache = Path(rows[0]) / "caches/modules-2/files-2.1"
    files, libraries, missing = {}, [], []
    for group, name, version, artifact in [r.split("\t") for r in rows[1:]]:
        folder = cache / group / name / version
        title, url, license_name = metadata(next(folder.glob("*/*.pom"), None))
        # Prefer the published files to any transformed copy used for compilation.
        path = next((p for p in sorted(folder.glob("*/*")) if p.suffix in (".aar", ".jar")
                     and not p.name.endswith(("-sources.jar", "-javadoc.jar"))), Path(artifact))
        notices = set()
        if path.is_file() and zipfile.is_zipfile(path):
            for data in texts(path):
                key = sha256(data).hexdigest()
                notices.add(key)
                files[key] = data
        # These modules inherit metadata. Keep the owner and release explicit so that
        # newly resolved versions require a fresh review. The BSD text is in the JAR.
        if group == "com.atlassian.commonmark" and version == "0.13.0" and name in {
            "commonmark", "commonmark-ext-gfm-tables", "commonmark-ext-gfm-strikethrough"
        }:
            license_name = "BSD-2-Clause"
            url = "https://github.com/commonmark/commonmark-java"
        # listenablefuture:1.0 declares guava-parent:26.0-android, which supplies its license.
        if (group, name, version) == ("com.google.guava", "listenablefuture", "1.0"):
            license_name = "Apache-2.0"
            url = "https://github.com/google/guava"
        if (group, name, version) == ("com.google.zxing", "core", "3.5.3"):
            license_name = "Apache-2.0"
            url = "https://github.com/zxing/zxing"
        if group == "io.github.webrtc-sdk":
            if version != "150.7871.10":
                raise ValueError("Update the WebRTC and SDK notices before regenerating")
            notices.update(WEBRTC)
            license_name = "BSD-3-Clause, MIT"
            url = "https://github.com/webrtc-sdk/android"
        if group == "com.android.tools" and name.startswith("desugar_jdk_libs"):
            notices.add(DESUGAR)
            license_name = "GPL-2.0 with Classpath Exception"
        if "apache" in license_name.lower() or group.startswith(("androidx.", "org.jetbrains.kotlin")):
            notices.add(APACHE)
            license_name = "Apache-2.0"
        if (firebase and group in {"com.google.android.gms", "com.google.firebase"} and
                license_name == "Android Software Development Kit License"):
            # This is an attribution and the publisher's terms link, not a copied SDK agreement.
            notice = ("Google LLC\nAndroid Software Development Kit License\n\n"
                      "Google lists this agreement for this library in its published package metadata. "
                      "Read the terms at the address below.\n" + url + "\n").encode()
            key = sha256(notice).hexdigest()
            notices.add(key)
            files[key] = notice
        if not notices or not license_name:
            missing.append((group, name, version, license_name, len(notices)))
        libraries.append(dict(group=group, name=name, version=version, title=title or name,
                              license=license_name, source=url, files=sorted(key + ".txt" for key in notices)))
    if missing:
        for record in missing:
            print("Review missing attribution", record)
        raise SystemExit(1)
    libraries.extend(json.loads((OUT / "plugin-host.json").read_bytes())["libraries"])
    for entry in libraries:
        for name in entry["files"]:
            key = name[:-4]
            data = files[key] if key in files else (OUT / name).read_bytes()
            if sha256(data).hexdigest() != key:
                raise ValueError(name)
    output.mkdir(exist_ok=True, parents=True)
    for key, data in files.items():
        name = key + ".txt"
        if firebase and (OUT / name).is_file():
            if (OUT / name).read_bytes() != data:
                raise ValueError(name)
            continue
        (output / name).write_bytes(data)
    (output / ("firebase.json" if firebase else "index.json")).write_text(json.dumps({"libraries": libraries}, indent=2, ensure_ascii=False) + "\n")
    print("Indexed", len(libraries), "Android runtime dependencies")


if __name__ == "__main__":
    main()
