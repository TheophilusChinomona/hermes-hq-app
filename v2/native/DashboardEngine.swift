import CommonCrypto
import CryptoKit
import Foundation
import JavaScriptCore

// Only app code is evaluated. File contents are passed as string arguments.
@MainActor
enum DashboardEngine {
    enum Failure: Error { case invalid, unavailable }
    private static let bridge: JSValue? = {
        guard let url = Bundle.main.url(forResource: "DashboardBridge", withExtension: "txt"),
            let source = try? String(contentsOf: url, encoding: .utf8),
            let context = JSContext()
        else { return nil }
        context.evaluateScript(source)
        return context.objectForKeyedSubscript("HQDashboard")
    }()

    static func call(_ method: String, _ arguments: [Any]) throws -> String {
        guard let bridge else { throw Failure.unavailable }
        bridge.context.exception = nil
        guard let value = bridge.invokeMethod(method, withArguments: arguments),
            bridge.context.exception == nil, value.isString, let string = value.toString()
        else {
            throw Failure.invalid
        }
        return string
    }

    static let formats: [[String]] = {
        guard let string = try? call("formats", []) else { return [] }
        return (try? JSONDecoder().decode([[String]].self, from: Data(string.utf8))) ?? []
    }()

    static func document(_ raw: String, json: Bool, title: String) throws -> DashboardDocument? {
        let result = try call("read", [raw, json, title])
        if result.isEmpty { return nil }
        return try DashboardDocument(result)
    }

    static func export(_ document: DashboardDocument, password: String) async throws -> Data {
        let html = try call("report", [document.raw])
        let fields = try await seal(Data(html.utf8), password: password)
        return Data(try call("protectedEnvelope", fields).utf8)
    }

    // Same format and cost as the desktop Web Crypto exporter.
    @concurrent private static func seal(_ data: Data, password: String) async throws -> [String] {
        var salt = [UInt8](repeating: 0, count: 16)
        var nonce = [UInt8](repeating: 0, count: 18)
        guard SecRandomCopyBytes(kSecRandomDefault, salt.count, &salt) == errSecSuccess,
            SecRandomCopyBytes(kSecRandomDefault, nonce.count, &nonce) == errSecSuccess
        else { throw Failure.unavailable }
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = password.withCString {
            CCKeyDerivationPBKDF(
                CCPBKDFAlgorithm(kCCPBKDF2), $0, password.utf8.count, salt, salt.count,
                CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 600000, &bytes, 32)
        }
        guard status == kCCSuccess else { throw Failure.unavailable }
        let box = try AES.GCM.seal(data, using: SymmetricKey(data: bytes))
        return [Data(nonce), Data(box.nonce), Data(salt), box.ciphertext + box.tag].map { $0.base64EncodedString() }
    }
}

nonisolated struct DashboardDocument: Sendable {
    let raw: String
    let cards: [JSONValue]
    let seconds: Int
    let source: String?
    let asOf: String?

    init(_ raw: String) throws {
        let root = try JSONValue.parse(Data(raw.utf8))
        guard let cards = root["cards"]?.array, !cards.isEmpty else { throw DashboardEngine.Failure.invalid }
        self.cards = cards
        self.raw = raw
        seconds = root["seconds"]?.int ?? 30
        source = root["source"]?.string
        asOf = root["asOf"]?.string
    }
}

extension ArtifactPin {
    var dashboardCandidate: Bool { isPage || (kind == .file && value.lowercased().hasSuffix(".tile.json")) }
    var dashboardLive: String? {
        guard kind == .file, value.hasPrefix("hq-live://") else { return nil }
        return try? DashboardEngine.call("liveTileSource", [value])
    }
}

@MainActor @Observable
final class DashboardReading {
    let pin: ArtifactPin
    private let account: String
    private weak var services: PagesServices?
    private(set) var document: DashboardDocument?
    private(set) var checked: Date?
    private(set) var approved: Bool
    private var generation = 0
    private(set) var failed = false
    private(set) var loading = false
    private(set) var legacy = false
    private var failures = 0
    var didClassify: (() -> Void)?

    init(_ pin: ArtifactPin, account: String, services: PagesServices?) {
        approved = Self.approved(pin, account: account)
        self.pin = pin
        self.account = account
        self.services = services
    }

    private static func previewKey(_ pin: ArtifactPin, account: String) -> String {
        let identity = [account, pin.profile, pin.value].joined(separator: "\u{0}")
        return "hq.dashboard.preview." + Data(SHA256.hash(data: Data(identity.utf8))).base64EncodedString()
    }

    static func approved(_ pin: ArtifactPin, account: String) -> Bool {
        UserDefaults.standard.bool(forKey: previewKey(pin, account: account))
    }

    static func allow(_ pin: ArtifactPin, account: String) {
        UserDefaults.standard.set(true, forKey: previewKey(pin, account: account))
    }

    func approve(_ visible: Bool) {
        generation += 1
        approved = visible
        UserDefaults.standard.set(visible, forKey: Self.previewKey(pin, account: account))
        if !visible {
            document = nil
            checked = nil
            failed = false
            failures = 0
            legacy = false
        }
        didClassify?()
    }

    func load() async {
        guard approved, !loading, !legacy, !Task.isCancelled, services?.account?.id == account else { return }
        let token = generation
        loading = true
        defer { loading = false }
        do {
            let next: DashboardDocument?
            if let source = pin.dashboardLive {
                next = try await live(source)
            } else {
                guard let path = pin.gatewayPath, !path.hasPrefix("hq-live:") else {
                    throw DashboardEngine.Failure.invalid
                }
                let context = MediaContext(accountId: account, profile: pin.profile, storedSessionId: pin.sessionId)
                let file = try await MediaLoader.shared.file(
                    path: path, name: pin.label, context: context,
                    progressKey: "dashboard|" + pin.id, fresh: true, keptOnFailure: false)
                let raw = try await Self.read(file)
                next = try DashboardEngine.document(raw, json: !pin.isPage, title: pin.name)
            }
            guard !Task.isCancelled, services?.account?.id == account, generation == token else { return }
            guard let next else {
                if document != nil { throw DashboardEngine.Failure.invalid }
                legacy = true
                didClassify?()
                return
            }
            document = next
            checked = Date()
            failures = 0
            failed = false
            didClassify?()
        } catch {
            if !Task.isCancelled && generation == token {
                failed = true
                failures = min(7, failures + 1)
                didClassify?()
            }
        }
    }

    @concurrent private static func read(_ url: URL) async throws -> String {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let data = try file.read(upToCount: 2_097_153) ?? Data()
        guard data.count <= 2_097_152, !data.isEmpty, let text = String(data: data, encoding: .utf8)
        else { throw DashboardEngine.Failure.invalid }
        return text
    }

    func watch() async {
        let interval = document?.seconds ?? 30
        let elapsed = Date().timeIntervalSince(checked ?? .distantPast)
        if !failed && (checked == nil || (interval > 0 && elapsed >= Double(interval))) { await load() }
        while approved && !legacy && !Task.isCancelled {
            let seconds = document?.seconds ?? 30
            guard seconds > 0 else { return }
            let wait = max(seconds, min(seconds * (1 << failures), 3600))
            do { try await Task.sleep(for: .seconds(wait)) } catch { return }
            if checked.map({ Date().timeIntervalSince($0) >= Double(seconds) - 1 }) != false { await load() }
        }
    }

    private func live(_ source: String) async throws -> DashboardDocument {
        guard let client = services?.gateway, services?.bots.contains(where: { $0.id == pin.profile }) == true
        else { throw DashboardEngine.Failure.unavailable }
        var cards: [[String: Any]] = []
        if source == "usage" {
            let result = try await PagesREST.json(
                client, "GET", "/api/analytics/usage",
                query: [URLQueryItem(name: "profile", value: pin.profile), URLQueryItem(name: "days", value: "7")],
                timeout: 30)
            guard result.object != nil else { throw DashboardEngine.Failure.unavailable }
            let report = UsageReport(json: result, asked: 7)
            let input = result["totals"]?["total_input"]?.int ?? 0
            let output = result["totals"]?["total_output"]?.int ?? 0
            var metric: [String: Any] = [
                "kind": "metric", "title": "Tokens · 7 days", "value": (report.tokens ?? 0).formatted(),
                "caption": "\(report.sessions ?? 0) chats",
            ]
            if report.daily.count > 1 { metric["points"] = report.daily.map(\.tokens) }
            cards = [
                metric,
                [
                    "kind": "metrics", "title": "Token breakdown",
                    "items": [
                        ["label": "Input", "value": input.formatted()],
                        ["label": "Output", "value": output.formatted()],
                    ],
                ],
            ]
        } else {
            let jobs = try await JobsStore.readList(client, scope: pin.profile)
            let paused = jobs.filter { TileJobs.isPaused($0) }.count
            let issues = jobs.filter { job in
                switch TileJobs.health(job) {
                case .failed, .late: true
                default: false
                }
            }.count
            cards = [
                [
                    "kind": "status", "title": "Scheduled jobs",
                    "items": [
                        ["label": "Total", "value": String(jobs.count)], ["label": "Paused", "value": String(paused)],
                        ["label": "Need attention", "value": String(issues), "tone": issues == 0 ? "good" : "bad"],
                    ],
                ]
            ]
            for job in jobs.prefix(24) {
                cards.append(["kind": "text", "title": job.name ?? job.id, "text": TileJobs.status(job)])
            }
        }
        let data = try JSONSerialization.data(withJSONObject: [
            "cards": cards, "source": source == "usage" ? "Hermes usage" : "Hermes Jobs", "seconds": 30,
        ])
        return try DashboardDocument(String(decoding: data, as: UTF8.self))
    }
}
