import Foundation

@main
struct QueuedPrompt {
    static func main() {
        func submit(_ options: [String: JSONValue], batch: Bool = true) -> JSONValue {
            var fields: [String: JSONValue] = ["text": "Proofread this", "submission_id": "hq-local-user-1"]
            fields.merge(options) { _, value in value }
            return AuthorityWire.adapt("prompt.submit", .object(fields), authority: true, clarifyBatch: batch).params
        }

        let ordinary = submit([:])
        precondition(ordinary["clarify_batch"]?.bool == true)
        precondition(ordinary["text"]?.string == "Proofread this")
        let guidance = ordinary["api_text"]!.string!
        let auto = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
        for model in [guidance, auto] {
            let prose = model.range(of: "visible plain-text paragraph in chat (at least 40 characters)")!
            let question = model.range(of: "use clarify with only the short question")!
            precondition(prose.upperBound < question.lowerBound && !model.contains("blank line"))
        }
        let queued = submit(["queued": true])
        precondition(queued["text"]?.string == "Proofread this" && queued["queued"]?.bool == true)
        precondition(queued["submission_id"]?.string == "hq-local-user-1")
        precondition(queued["clarify_batch"] == nil && queued["api_text"] == nil)
        let prepared = submit(["queued": true, "api_text": "Prepared context"])
        precondition(prepared["api_text"]?.string == "Prepared context" && prepared["clarify_batch"]?.bool == true)
        precondition(submit(["surface": "voice-live"])["clarify_batch"] == nil)
        precondition(submit([:], batch: false)["clarify_batch"] == nil)
        print("Plain queued text stays editable. Ordinary and prepared turns keep question support.")
    }
}
