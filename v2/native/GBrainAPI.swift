import Foundation

/// The dashboard and chat have different audiences. Never fall back from /ask to
/// /search or /facts, even on gateways that predate Bot-scoped lookup.
struct GBrainAPI {
    let context: MorePages.Context
    let profile: String
    var readOnly = false
    var stillHere: () -> Bool = { true }

    var writable: Bool { !readOnly && context.canWrite && current }
    var botName: String { context.botName(profile) }
    var current: Bool {
        !context.account.isOpenClaw && context.services.account?.id == context.account.id &&
        context.pages.gateway === context.client && context.client.account.id == context.account.id &&
        !context.client.isShutDown && context.botChoices.contains { $0.id == profile && !$0.hidden } && stillHere()
    }

    struct Problem: LocalizedError {
        let message: String
        nonisolated var errorDescription: String? { message }
        static let invalid = Problem(message: "GBrain returned an incomplete response. Try again.")
    }

    static func reason(_ error: Error) -> String {
        PageStates.scrubbed(CapabilitiesStore.detail(error))
    }

    struct Status {
        let installed: Bool
        let ready: Bool
        let pageCount: Int?
        let supportsPrivateFacts: Bool
        let supportsCorrections: Bool
        let enabled: Bool?
        let autoRecall: Bool?
        let allowWrites: Bool?

        init(_ json: JSONValue) throws {
            guard let installed = json["installed"]?.bool, let ready = json["ready"]?.bool else { throw Problem.invalid }
            self.installed = installed
            self.ready = installed && ready
            pageCount = json["stats"]?["total_pages"]?.int
            supportsPrivateFacts = json["supports_private_facts"]?.bool == true
            supportsCorrections = json["supports_fact_corrections"]?.bool == true
            let settings = json["settings"]
            enabled = settings?["enabled"]?.bool
            autoRecall = settings?["auto_recall"]?.bool
            allowWrites = settings?["allow_writes"]?.bool
        }

        var unavailable: String? {
            if !installed { return "Install GBrain on the computer running Hermes." }
            if !ready { return "GBrain isn’t ready. Check its database and setup on the gateway." }
            return nil
        }

        var saveIssue: String? {
            unavailable ?? (supportsPrivateFacts ? nil : "Update GBrain to support private facts before saving.")
        }
    }

    struct Page {
        let slug: String
        let title: String
        let source: String?
        let snippet: String?

        init?(_ row: JSONValue) {
            guard let slug = RosterText.trimmed(row["slug"] ?? row["from_slug"] ?? row["to_slug"] ?? row["page_slug"] ?? row),
                  slug.count <= 255, slug.range(of: #"^[\p{L}\p{N}\p{M}_][\p{L}\p{N}\p{M}_.-]*(?:[:/][\p{L}\p{N}\p{M}_][\p{L}\p{N}\p{M}_.-]*)*$"#, options: .regularExpression) != nil
            else { return nil }
            self.slug = slug
            title = RosterText.trimmed(row["title"] ?? row["from_title"] ?? row["to_title"]) ?? slug
            source = RosterText.trimmed(row["source_id"] ?? row["from_source_id"] ?? row["to_source_id"])
            if let source, !GBrainAPI.validSource(source) { return nil }
            snippet = RosterText.trimmed(row["snippet"] ?? row["context"])
        }

        init?(citation url: URL) {
            let link = url.absoluteString
            guard link.hasPrefix("#gbrain/"), link.count < 3200 else { return nil }
            let parts = link.dropFirst(8).split(separator: "?", omittingEmptySubsequences: false)
            guard parts.count <= 2, let slug = String(parts[0]).removingPercentEncoding else { return nil }
            var row: JSONValue = ["slug": .string(slug)]
            if parts.count == 2 {
                guard parts[1].hasPrefix("source_id=") else { return nil }
                let source = String(parts[1].dropFirst(10))
                guard GBrainAPI.validSource(source) else { return nil }
                row = ["slug": .string(slug), "source_id": .string(source)]
            }
            self.init(row)
        }

        var path: String? {
            slug.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~/")))
        }
    }

    static func validSource(_ source: String) -> Bool {
        source.range(of: #"^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$"#, options: .regularExpression) != nil
    }

    enum Visibility: String {
        case `private`, shared = "world"
        var label: String { self == .private ? "Private" : "Shared" }
        var explanation: String {
            self == .private ? "Hidden from Bot recall." : "Connected agents can recall this fact."
        }
    }

    struct Fact {
        let text: String
        let visibility: Visibility?
        let entity: String?
        let id: String?
        let source: String?
        let kind: String
        var correctable: Bool {
            guard let id, let n = Int(id), n > 0, String(n) == id, let source else { return false }
            return GBrainAPI.validSource(source) && visibility != nil
        }

        init?(_ row: JSONValue) {
            guard let text = RosterText.trimmed(row["fact"]) else { return nil }
            self.text = text
            visibility = row["visibility"]?.string.flatMap(Visibility.init)
            entity = RosterText.trimmed(row["entity"])
            id = row["id"]?.string
            source = row["source_id"]?.string
            kind = RosterText.trimmed(row["kind"]) ?? "fact"
        }
    }

    enum Collection { case pages, facts, ask }

    struct Results {
        var pages: [Page] = []
        var facts: [Fact] = []
        var empty: Bool { pages.isEmpty && facts.isEmpty }

        init(_ json: JSONValue, collection: Collection) throws {
            let notes = json["facts"]?.array
            if collection == .facts {
                guard notes != nil else { throw Problem.invalid }
            } else {
                let recent = collection == .pages ? json["pages"]?.array : nil
                guard let rows = json["results"]?.array ?? recent else { throw Problem.invalid }
                pages = rows.filter { row in
                    collection != .ask || (row["visibility"]?.string != "private" && row["readable_by"] == nil &&
                        row["result_type"]?.string != "fact" && row["fact_id"] == nil)
                }.compactMap { Page($0) }
            }
            facts = (notes ?? []).compactMap(Fact.init).filter { collection != .ask || $0.visibility == .shared }
        }
    }

    struct Entry {
        let text: String
        let date: String?
        init?(_ row: JSONValue) {
            let event = row["entry"] ?? row["event"] ?? row["description"] ?? row["summary"]
            guard let text = RosterText.trimmed(event ?? row["text"] ?? row["content"] ?? row) else { return nil }
            self.text = text
            date = RosterText.trimmed(row["date"] ?? row["timestamp"])
        }
    }

    struct Detail {
        let title: String?
        let summary: String?
        let content: String?
        let links: [Page]
        let backlinks: [Page]
        let timeline: [Entry]
        let includesLinks: Bool

        init(_ json: JSONValue) throws {
            title = RosterText.trimmed(json["title"])
            summary = RosterText.trimmed(json["compiled_truth"])
            content = RosterText.trimmed(json["content"])
            guard title != nil || summary != nil || content != nil else { throw Problem.invalid }
            links = (json["neighbors"]?.array ?? []).compactMap(Page.init)
            backlinks = (json["backlinks"]?.array ?? []).compactMap(Page.init)
            timeline = (json["timeline"]?.array ?? []).compactMap(Entry.init)
            includesLinks = json["neighbors"]?.array != nil && json["backlinks"]?.array != nil &&
                json["timeline"]?.array != nil && json["brief"]?.bool != true
        }
    }

    private func request(_ route: String, _ items: [URLQueryItem] = [], body: JSONValue? = nil, patch: Bool = false) async throws -> JSONValue {
        try Task.checkCancellation()
        guard current, context.isOnline else { throw Problem(message: "Reconnect to this Bot’s gateway and try again.") }
        guard body == nil || writable else { throw Problem(message: "This gateway is read-only.") }
        let path = "/api/plugins/\(PluginCatalogEntry.gbrainPluginName)/" + route
        let query = [URLQueryItem(name: "profile", value: profile)] + items
        let method = body == nil ? "GET" : (patch ? "PATCH" : "POST")
        let data = try await context.client.rest(method, path, query: query, body: try body?.encoded())
        try Task.checkCancellation()
        guard current else { throw Problem(message: "The gateway or Bot changed. Reopen GBrain.") }
        guard let json = try? JSONValue.parse(data), json.object != nil else { throw Problem.invalid }
        if json["ok"]?.bool != true && !(["status", "settings"].contains(route) && json["ok"] == nil) {
            throw Problem(message: RosterText.trimmed(json["error"] ?? json["detail"]) ?? Problem.invalid.message)
        }
        return json
    }

    func status() async throws -> Status {
        do { return try Status(await request("status")) }
        catch let error as HTTPError where error.status == 404 {
            throw Problem(message: "GBrain isn’t available for this Bot. Check More → GBrain for setup.")
        }
    }

    func lookup(_ collection: Collection, query: String) async throws -> Results {
        let q = URLQueryItem(name: "q", value: query)
        let json: JSONValue
        switch collection {
        case .pages where query.isEmpty:
            json = try await request("pages", [.init(name: "limit", value: "24")])
        case .pages:
            json = try await request("search", [q, .init(name: "mode", value: "keyword"), .init(name: "limit", value: "12")])
        case .facts:
            json = try await request("facts", [q])
        case .ask:
            guard !query.isEmpty else { throw Problem(message: "Enter a question first.") }
            do { json = try await request("ask", [q]) }
            catch let error as HTTPError where [404, 405].contains(error.status) {
                throw Problem(message: "Update GBrain to look up shared sources here, or draft your question in chat.")
            }
        }
        return try Results(json, collection: collection)
    }

    func detail(_ page: Page, brief: Bool) async throws -> Detail {
        guard let path = page.path else { throw Problem.invalid }
        var items = page.source.map { [URLQueryItem(name: "source_id", value: $0)] } ?? []
        if brief { items.append(.init(name: "brief", value: "true")) }
        do {
            let json = try await request("pages/" + path, items)
            if let slug = json["slug"]?.string, slug != page.slug { throw Problem.invalid }
            if let source = page.source, let actual = json["source_id"]?.string, actual != source { throw Problem.invalid }
            return try Detail(json)
        }
        catch let error as HTTPError where brief && [400, 422].contains(error.status) {
            return try await detail(page, brief: false)
        }
    }

    func setRecall(_ enabled: Bool) async throws {
        guard writable, try await status().enabled == true else { throw Problem.invalid }
        let json = try await request("settings", body: ["auto_recall": .bool(enabled)], patch: true)
        guard json["settings"]?["auto_recall"]?.bool == enabled else { throw Problem.invalid }
    }

    func save(_ text: String, visibility: Visibility, replacing original: Fact? = nil) async throws {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, words.count <= 2000, !words.hasPrefix("-"), writable else {
            throw Problem(message: "Check the gateway permissions and enter up to 2,000 characters without a leading dash.")
        }
        // This is a reviewed human write. Only Bot tools depend on settings.allow_writes.
        let state = try await status()
        if let issue = state.saveIssue { throw Problem(message: issue) }
        if let original {
            guard state.supportsCorrections, original.correctable, let id = original.id, let source = original.source,
                  visibility == original.visibility else { throw Problem.invalid }
            _ = try await request("facts/" + id, body: ["fact": .string(words), "visibility": .string(visibility.rawValue),
                "source_id": .string(source), "entity": .string(original.entity ?? ""), "kind": .string(original.kind)], patch: true)
            return
        }
        _ = try await request("facts", body: ["fact": .string(words), "visibility": .string(visibility.rawValue), "provenance": "Hermes HQ"])
    }
}
