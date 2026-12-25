import Darwin
import Foundation
import Security

// The extension and the host have no shared container. Launch Services passes
// an empty private file. Check its live POSIX lock owner against the bundled
// extension before releasing any labels. Always write through the checked fd.
enum SharePicker {
    static func respond(_ request: MacFields) throws {
        guard let path = request["path"] as? String,
              let plugins = Bundle.main.builtInPlugInsURL else { throw MacFailure.input }
        let fd = open(path, O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw MacFailure.denied }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode == S_IFREG | 0o600, info.st_nlink == 1,
              info.st_uid == geteuid(), info.st_size == 0 else { throw MacFailure.denied }
        func owner() throws -> pid_t {
            var lock = flock()
            lock.l_type = Int16(F_WRLCK)
            lock.l_whence = Int16(SEEK_SET)
            guard fcntl(fd, F_GETLK, &lock) == 0, lock.l_type == F_WRLCK, lock.l_pid > 0,
                  lock.l_start == 0, lock.l_len == 0 else { throw MacFailure.denied }
            return lock.l_pid
        }
        let pid = try owner()
        let pathToExtension = plugins.appendingPathComponent("HQBotShare.appex")
        var bundled: SecStaticCode?
        var requirement: SecRequirement?
        var running: SecCode?
        let attributes = [kSecGuestAttributePid as String: NSNumber(value: pid)] as CFDictionary
        guard SecStaticCodeCreateWithPath(pathToExtension as CFURL, [], &bundled) == errSecSuccess,
              let bundled, SecCodeCopyDesignatedRequirement(bundled, [], &requirement) == errSecSuccess,
              let requirement, SecCodeCopyGuestWithAttributes(nil, attributes, [], &running) == errSecSuccess,
              let running, SecCodeCheckValidity(running, [], requirement) == errSecSuccess,
              try owner() == pid else { throw MacFailure.denied }
        guard let choices = request["choices"] as? [MacFields] else { return }
        let data = try JSONSerialization.data(withJSONObject: ["choices": choices, "faces": request["faces"] as? [String: String] ?? [:]])
        guard data.count <= 2_000_000 else { throw MacFailure.large }
        try FileHandle(fileDescriptor: fd, closeOnDealloc: false).write(contentsOf: data)
    }
}
