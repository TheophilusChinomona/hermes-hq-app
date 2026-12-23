import AppKit
import Foundation

// A user-opened AppKit sheet, bound to a pending gateway request. macOS chooses
// whether to offer suggestions. No browsing session or page script is involved.
@MainActor enum ProtectedPrompt {
  private static func sanitize(_ raw: String, limit: Int = 256) -> String {
    var result = ""
    var previousWasSpace = true
    for scalar in raw.unicodeScalars {
      let value = scalar.value
      if value == 0x09 || value == 0x0A || value == 0x0B || value == 0x0C || value == 0x0D ||
        value == 0x20 || value == 0x85 || value == 0x2028 || value == 0x2029 {
        if !previousWasSpace {
          result.append(" ")
          previousWasSpace = true
        }
        continue
      }
      if value <= 0x1F || (value >= 0x7F && value <= 0x9F) ||
        value == 0x061C || value == 0x200E || value == 0x200F ||
        (value >= 0x202A && value <= 0x202E) || (value >= 0x2066 && value <= 0x2069) {
        continue
      }
      result.unicodeScalars.append(scalar)
      previousWasSpace = false
    }
    if result.hasSuffix(" ") { result.removeLast() }
    if result.count > limit {
      return String(result.prefix(max(1, limit - 1))) + "…"
    }
    return result
  }

  private static func address(of object: AnyObject) -> UInt64 {
    UInt64(UInt(bitPattern: Unmanaged.passUnretained(object).toOpaque()))
  }

  private static func matchesWindow(_ expected: UInt64, window: NSWindow) -> Bool {
    if address(of: window) == expected { return true }
    guard let root = window.contentView else { return false }
    var ancestor: NSView? = root
    while let view = ancestor {
      if address(of: view) == expected { return true }
      ancestor = view.superview
    }
    var queue = root.subviews
    var index = 0
    while index < queue.count {
      let view = queue[index]
      index += 1
      if address(of: view) == expected { return true }
      queue.append(contentsOf: view.subviews)
    }
    return false
  }

  static func show(_ input: MacFields) async throws -> MacFields {
    guard let parent = NSApp.keyWindow, parent.isVisible, parent.attachedSheet == nil,
      let operation = input["field"] as? String, ["code", "save", "secret", "sudo"].contains(operation),
      let profile = input["profile"] as? String,
      let site = input["site"] as? String, !site.isEmpty,
      let gateway = input["gateway"] as? String,
      let until = input["expires"] as? Double
    else { throw MacFailure.input }
    if let rawHandle = input["windowHandle"] {
      guard let hex = rawHandle as? String, !hex.isEmpty, hex.count <= 16,
        hex.allSatisfy(\.isHexDigit),
        let expected = UInt64(hex, radix: 16), expected != 0,
        matchesWindow(expected, window: parent)
      else { throw MacFailure.input }
    }
    let safeSite = sanitize(site, limit: 256)
    let safeGateway = sanitize(gateway, limit: 256)
    let safeProfile = sanitize(profile, limit: 128)
    guard !safeSite.isEmpty, !safeGateway.isEmpty, !safeProfile.isEmpty else { throw MacFailure.input }
    let timeout = min(180, until / 1000 - Date().timeIntervalSince1970)
    guard timeout > 0 else { throw MacFailure.missing }
    let saving = operation == "save"
    let code = operation == "code"
    let alert = NSAlert()
    alert.messageText = saving ? "Save login in the Bot’s vault?" : code ? "Submit verification code?" :
      operation == "sudo" ? "Send administrator password?" : "Send secret to gateway?"
    alert.informativeText =
      "Continue only if you started this request and trust this gateway.\n\nGateway  \(safeGateway)\nBot  @\(safeProfile)\n\(saving || code ? "Requested site" : "Request")  \(safeSite)"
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
