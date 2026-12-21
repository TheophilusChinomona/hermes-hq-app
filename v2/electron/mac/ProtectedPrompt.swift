import AppKit
import Foundation

// A user-opened AppKit sheet, bound to a pending gateway request. macOS chooses
// whether to offer suggestions. No browsing session or page script is involved.
@MainActor enum ProtectedPrompt {
  static func show(_ input: MacFields) async throws -> MacFields {
    guard let parent = NSApp.keyWindow, parent.isVisible, parent.attachedSheet == nil,
      let operation = input["field"] as? String, ["code", "save", "secret", "sudo"].contains(operation),
      let profile = input["profile"] as? String,
      let site = input["site"] as? String, !site.isEmpty,
      let gateway = input["gateway"] as? String,
      let until = input["expires"] as? Double
    else { throw MacFailure.input }
    let timeout = min(180, until / 1000 - Date().timeIntervalSince1970)
    guard timeout > 0 else { throw MacFailure.missing }
    let saving = operation == "save"
    let code = operation == "code"
    let alert = NSAlert()
    alert.messageText = saving ? "Save login in the Bot’s vault?" : code ? "Submit verification code?" :
      operation == "sudo" ? "Send administrator password?" : "Send secret to gateway?"
    alert.informativeText =
      "Gateway  \(gateway)\nBot  @\(profile)\n\(saving || code ? "Requested site" : "Request")  \(site)\n\nContinue only if you started this request and trust this gateway."
    alert.addButton(withTitle: saving ? "Save login" : code ? "Submit code" : "Send")
    alert.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
    let region = NSView(frame: NSRect(x: 0, y: 0, width: 320, height: saving ? 72 : 32))
    let name = NSTextField(frame: NSRect(x: 0, y: 40, width: 320, height: 28))
    let input = NSSecureTextField(frame: NSRect(x: 0, y: 2, width: 320, height: 28))
    if saving {
      name.placeholderString = "Username or email"
      name.setAccessibilityLabel("Login name")
      name.contentType = .username
      region.addSubview(name)
      name.nextKeyView = input
    }
    input.placeholderString = code ? "One-time code" : operation == "secret" ? "Secret" : "Password"
    input.setAccessibilityLabel(input.placeholderString)
    if saving || code { input.contentType = saving ? .password : .oneTimeCode }
    region.addSubview(input)
    alert.accessoryView = region
    alert.window.initialFirstResponder = saving ? name : input
    alert.window.isRestorable = false
    let expiry = Task { @MainActor in
      try? await Task.sleep(for: .seconds(timeout))
      if !Task.isCancelled && alert.window.sheetParent === parent {
        parent.endSheet(alert.window, returnCode: .cancel)
      }
    }
    defer {
      expiry.cancel()
      input.stringValue = ""
      name.stringValue = ""
    }
    let result = await alert.beginSheetModal(for: parent)
    guard result == .alertFirstButtonReturn else { return ["status": "cancelled"] }
    let account = name.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !input.stringValue.isEmpty, !saving || !account.isEmpty else { throw MacFailure.input }
    return ["status": "done", "value": input.stringValue, "identifier": account]
  }
}
