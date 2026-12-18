import Foundation

@main struct DashboardContract {
    @MainActor static func main() async throws {
        let raw =
            #"{"cards":[{"kind":"metric","title":"Orders","value":37},{"kind":"progress","title":"Complete","shape":"ring","value":18,"max":25}]}"#
        let html = "<script id=\"hq-tile\" type=\"application/json\">" + raw + "</script><script>throw Error()</script>"
        let file = try DashboardEngine.document(raw, json: true, title: "")
        let page = try DashboardEngine.document(html, json: false, title: "")
        guard let file, let page, file.cards == page.cards, page.cards.count == 2, page.seconds == 30 else {
            fatalError("Different tile data")
        }
        precondition((try? DashboardEngine.document(#"{"live":"jobs"}"#, json: true, title: "")) == nil)
        let choices = DashboardEngine.formats
        precondition(choices.contains { $0.first == "chart" })
        let result = try await DashboardEngine.export(page, password: "Fixture 🔒 passphrase")
        try result.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
    }
}
