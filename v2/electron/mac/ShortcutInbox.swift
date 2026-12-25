import Foundation

struct ShortcutFailure: LocalizedError, Sendable {
  var detail: String
  var errorDescription: String? { detail }
  init(_ detail: String) { self.detail = detail }
}

struct ShortcutAnswer: Sendable {
  let text: String
  let values: [String]
  let choices: [ShortcutOption]
  let tasks: [ShortcutTask]
  let preferred: String?
  init(_ fields: MacFields) {
    preferred = fields["preferred"] as? String
    text = fields["text"] as? String ?? ""
    values = fields["values"] as? [String] ?? []
    choices = (fields["choices"] as? [MacFields] ?? []).compactMap(ShortcutOption.init)
    tasks = (fields["tasks"] as? [MacFields] ?? []).compactMap(ShortcutTask.init)
  }

  // A saved parameter that no longer resolves must not turn into an omitted
  // parameter. Only the latter may use the user's preferred Bot. Match the
  // same bytes as the desktop broker, even for canonically equivalent text.
  func resolve(_ id: String) throws -> ShortcutOption {
    let matches = choices.filter { $0.id.utf8.elementsEqual(id.utf8) }
    guard !id.isEmpty, matches.count == 1 else {
      throw ShortcutFailure("Open the right gateway and choose the item again in Shortcuts.")
    }
    return matches[0]
  }
}
struct ShortcutOption: Sendable {
  let id: String
  let name: String
  let detail: String
  init?(_ data: MacFields) {
    guard let id = data["id"] as? String, let name = data["name"] as? String else { return nil }
    self.id = id
    self.name = name
    detail = data["detail"] as? String ?? ""
  }
}

struct ShortcutTask: Sendable {
  let id, title, notes: String
  let tags: [String]
  let due, created, finished: String?
  let done, flagged: Bool
  init?(_ data: MacFields) {
    guard let id = data["id"] as? String, let title = data["title"] as? String else { return nil }
    self.id = id
    self.title = title
    notes = data["notes"] as? String ?? ""
    tags = data["tags"] as? [String] ?? []
    due = data["due"] as? String
    created = data["created"] as? String
    finished = data["finished"] as? String
    done = data["done"] as? Bool ?? false
    flagged = data["flagged"] as? Bool ?? false
  }
}

/// Runs in the desktop process. Only the native intents can enqueue work.
/// Nothing runs a network listener, registers an incoming URL scheme, or
/// passes a credential or message through command-line arguments.
@MainActor final class ShortcutInbox {
  // Native fixtures can run perform() with their own inbox without registering
  // shortcuts with macOS or replacing a process-wide singleton.
  @TaskLocal static var current: ShortcutInbox?
  static var shared: ShortcutInbox { current ?? desktop }
  private static let desktop = ShortcutInbox { HQMacShortcuts.updateAppShortcutParameters() }
  private var register: (() -> Void)?
  init(register: @escaping () -> Void) { self.register = register }
  private struct Pending {
    let answer: CheckedContinuation<ShortcutAnswer, Error>
    let timeout: Task<Void, Never>
  }
  private var waiting: CheckedContinuation<MacFields, Never>?
  private var requests: [String: Pending] = [:]
  private var queue: [MacFields] = []
  private var closed = false

  private func submit(_ value: MacFields) {
    if let next = waiting {
      waiting = nil
      next.resume(returning: value)
    } else {
      queue.append(value)
    }
  }

  func next() async -> MacFields {
    if closed { return ["closed": true] }
    if let register {
      self.register = nil
      register()
    }
    if !queue.isEmpty { return queue.removeFirst() }
    if waiting != nil { return ["closed": true] }
    return await withCheckedContinuation { waiting = $0 }
  }

  /// A chat chosen from a system suggestion. Only its id is passed on.
  func opened(_ conversation: String) { submit(["conversation": conversation]) }

  private func cancel(_ id: String) {
    guard let item = requests.removeValue(forKey: id) else { return }
    item.timeout.cancel()
    if let index = queue.firstIndex(where: { $0["ticket"] as? String == id }) {
      queue.remove(at: index)
    } else {
      submit(["cancel": id])
    }
    item.answer.resume(
      throwing: ShortcutFailure("The shortcut stopped. Check the app before trying again."))
  }

  func call(_ command: String, _ args: MacFields = [:], seconds: Int = 35) async throws
    -> ShortcutAnswer
  {
    try Task.checkCancellation()
    guard !closed, requests.count < 16 else { throw ShortcutFailure("Open the app and try again.") }
    let id = UUID().uuidString
    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { answer in
        let timeout = Task {
          try? await Task.sleep(for: .seconds(seconds))
          if !Task.isCancelled { cancel(id) }
        }
        requests[id] = Pending(answer: answer, timeout: timeout)
        submit([
          "ticket": id, "command": command, "args": args,
          "expires": Date().addingTimeInterval(Double(seconds)).timeIntervalSince1970 * 1000,
        ])
      }
    } onCancel: {
      Task { @MainActor in self.cancel(id) }
    }
  }

  func settle(_ reply: MacFields) -> Bool {
    guard let id = reply["ticket"] as? String, let item = requests.removeValue(forKey: id) else {
      return false
    }
    item.timeout.cancel()
    if let message = reply["error"] as? String {
      item.answer.resume(throwing: ShortcutFailure(message))
    } else if let result = reply["result"] as? MacFields {
      item.answer.resume(returning: ShortcutAnswer(result))
    } else {
      item.answer.resume(throwing: ShortcutFailure("Open the app to check the result."))
    }
    return true
  }

  func close() {
    closed = true
    for id in Array(requests.keys) { cancel(id) }
    waiting?.resume(returning: ["closed": true])
    waiting = nil
    queue.removeAll()
  }
}
