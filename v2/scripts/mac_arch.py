"""Match Electron's Mac target names to the native toolchain and check the packaged code."""
import os
from pathlib import Path
import platform
import plistlib
import subprocess


APPLE_ARCH = {'arm64': 'arm64', 'x64': 'x86_64'}


def mac_arch(value=None):
    if value is None:
        machine = platform.machine().lower()
        aliases = {'x86_64': 'x64', 'amd64': 'x64', 'aarch64': 'arm64'}
        value = os.getenv('HQ_MAC_ARCH', aliases.get(machine, machine))
    if value not in APPLE_ARCH:
        raise ValueError('Choose arm64 or x64 for the Mac build.')
    return value


def catalyst_settings(arch):
    settings = ['-destination', 'generic/platform=macOS,variant=Mac Catalyst',
                'ARCHS=' + APPLE_ARCH[arch], 'ONLY_ACTIVE_ARCH=NO']
    # The pinned project enables ThinLTO. Xcode 27's Intel linker fails
    # relocating SwiftUI metadata in this target with ThinLTO enabled.
    if arch == 'x64':
        # With -Onone, Xcode otherwise produces unsigned HQ.debug.dylib
        # and __preview.dylib alongside the Intel Workspace executable.
        settings.extend(['SWIFT_LTO=NO', 'LLVM_LTO=NO', 'ENABLE_DEBUG_DYLIB=NO'])
    return settings


def verify_architecture(bundle, arch):
    """Check every Mach-O, including nested frameworks, extensions and Node modules."""
    target = APPLE_ARCH[arch]
    for path in bundle.rglob('*'):
        if path.is_symlink() or not path.is_file():
            continue
        if path.name == 'Info.plist' and path.parent.name == 'Contents':
            info = plistlib.loads(path.read_bytes())
            if arch == 'x64' and 'arm64' in info.get('UIRequiredDeviceCapabilities', []):
                raise ValueError(f'{path} requires Apple silicon')
        with path.open('rb') as stream:
            magic = stream.read(4)
        # 64-bit little-endian Mach-O and both universal header formats.
        if magic in (b'\xcf\xfa\xed\xfe', b'\xca\xfe\xba\xbe', b'\xca\xfe\xba\xbf'):
            subprocess.run(['lipo', path, '-verify_arch', target], check=True)


if __name__ == '__main__':
    import sys
    verify_architecture(Path(sys.argv[1]), mac_arch(sys.argv[2]))
