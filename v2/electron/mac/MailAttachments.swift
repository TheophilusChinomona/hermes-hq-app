import AppKit

extension MacService {
    // Only the local Review in Mail button reaches this handler. mailto:
    // cannot carry attachments. Mail copies the private files into a draft.
    @MainActor static func compose(_ draft: MacFields) throws {
        if draft["kind"] as? String == "text" { return try composeText(draft) }
        var fields = draft
        fields.removeValue(forKey: "kind")
        let attached = fields.removeValue(forKey: "attachments")
        let url = try mailURL(fields)
        guard let attached else {
            guard NSWorkspace.shared.open(url) else { throw MacFailure.missing }
            return
        }
        guard let files = attached as? [MacFields], (1...5).contains(files.count),
              let to = fields["to"] as? [String], let cc = fields["cc"] as? [String],
              let subject = fields["subject"] as? String, let body = fields["body"] as? String
        else { throw MacFailure.input }
        let folder = try SharePayload.newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        var total = 0
        var paths: [String] = []
        for file in files {
            guard let name = file["name"] as? String,
                  name.range(of: #"\A[a-zA-Z0-9_-][a-zA-Z0-9_ -]{0,95}\.(txt|pdf|png|jpe?g|csv)\z"#,
                             options: [.regularExpression, .caseInsensitive]) != nil,
                  let encoded = file["data"] as? String, let bytes = Data(base64Encoded: encoded),
                  !bytes.isEmpty, bytes.count == file["bytes"] as? Int, total + bytes.count <= 98304
            else { throw MacFailure.input }
            total += bytes.count
            let copy = folder.appendingPathComponent(name)
            try bytes.write(to: copy, options: .withoutOverwriting)
            paths.append(copy.path)
        }
        func list(_ values: [String]) -> NSAppleEventDescriptor {
            let array = NSAppleEventDescriptor.list()
            for value in values { array.insert(.init(string: value), at: 0) }
            return array
        }
        let script = """
        on reviewmail(addressees, copies, heading, mailBody, filePaths)
            tell application id "com.apple.mail"
                set note to make new outgoing message with properties {subject:heading, content:mailBody, visible:false}
                tell note
                    repeat with addr in addressees
                        make new to recipient at end of to recipients with properties {address:(contents of addr)}
                    end repeat
                    repeat with addr in copies
                        make new cc recipient at end of cc recipients with properties {address:(contents of addr)}
                    end repeat
                    repeat with filePath in filePaths
                        set mailFile to POSIX file (contents of filePath) as alias
                        make new attachment with properties {file name:mailFile} at after the last paragraph
                    end repeat
                    save
                    set visible to true
                end tell
                activate
            end tell
        end reviewmail
        """
        _ = try runHandler(script, "reviewmail", [list(to), list(cc), .init(string: subject), .init(string: body), list(paths)])
    }
}
