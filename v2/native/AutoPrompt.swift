import Foundation

/// A reconnect can echo the model prompt instead of the original user text.
/// Accept only the short tag or a known single-line desktop or mobile guide.
nonisolated enum AutoPrompt {
    private static let prefix = try! NSRegularExpression(
        pattern: #"\A\[Hermes HQ Auto\](?:\r?\n\[(?:Use this guidance only on messages with the Auto tag\.|Apply this guidance only to requests tagged \[Hermes HQ Auto\],)[^\r\n]*\])?\r?\n\r?\n(?=\s*\S)"#)

    static func visible(_ text: String) -> String {
        guard text.hasPrefix("[Hermes HQ Auto]"),
              let match = prefix.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let range = Range(match.range, in: text) else { return text }
        return String(text[range.upperBound...])
    }
}
