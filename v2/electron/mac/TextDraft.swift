import AppKit

extension MacService {
    struct TextDraft: Equatable { let to: [String]; let body: String }

    static func textDraft(_ draft: MacFields) throws -> TextDraft {
        let keys: Set<String> = ["id", "at", "profile", "kind", "to", "cc", "subject", "body"]
        guard keys.isSuperset(of: draft.keys), draft["kind"] as? String == "text",
              let to = draft["to"] as? [String], (1...20).contains(to.count),
              to.allSatisfy({ !$0.trimmingCharacters(in: .whitespaces).isEmpty && $0.utf16.count <= 254 &&
                  $0.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil }),
              let body = draft["body"] as? String, body.utf16.count <= 12000,
              !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !body.contains("\0")
        else { throw MacFailure.input }
        return TextDraft(to: to, body: body)
    }

    // Only the local Review in Messages button reaches this. Messages opens with the people and the words filled in,
    // and sends nothing until the user does.
    @MainActor static func composeText(_ raw: MacFields) throws {
        let draft = try textDraft(raw)
        guard let service = NSSharingService(named: .composeMessage), service.canPerform(withItems: [draft.body])
        else { throw MacFailure.missing }
        service.recipients = draft.to
        service.perform(withItems: [draft.body])
    }
}
