import Foundation
import Testing
@testable import HermesHQNative

/// Skills Hermes has revoked, and looking inside a hub skill before it is installed (Hermes 1.1.0).
@MainActor struct Hermes110SkillsTests {
    // MARK: Revoked

    @Test func aRevokedSkillIsOffAndSaysWhy() throws {
        let row: JSONValue = ["name": "old-notes", "description": "x", "enabled": true, "usage": 0, "provenance": "hub",
                              "revoked": "This skill was withdrawn.\nUninstall it."]
        let skill = try #require(CapabilitiesStore.skill(row))
        #expect(!skill.enabled && skill.revoked == "This skill was withdrawn.\nUninstall it.")
        #expect(CapabilitiesStore.skill(["name": "a", "revoked": ""])?.revoked == "Hermes no longer allows this skill.")
        let plain = CapabilitiesStore.skill(["name": "a", "enabled": true])
        #expect(plain?.revoked == nil && plain?.enabled == true)
        #expect(CapabilitiesStore.skill(["name": "a", "revoked": .null])?.revoked == nil)
    }

    @Test func aSkillListKeptByAnOlderHQStillReads() throws {
        let old = #"{"name":"a","description":"","enabled":true}"#
        #expect(try JSONDecoder().decode(SkillInfo.self, from: Data(old.utf8)).revoked == nil)
        let skill = SkillInfo(name: "a", description: "", enabled: false, revoked: "Gone.")
        #expect(try JSONDecoder().decode(SkillInfo.self, from: JSONEncoder().encode(skill)) == skill)
    }

    // MARK: Preview and scan

    private let preview: JSONValue = ["name": "pdf-tools", "description": "Reads\u{202E} PDFs", "source": "github", "identifier": "example/skills/pdf-tools",
                                      "trust_level": "community", "repo": "example/skills", "tags": ["pdf"], "skill_md": "# PDF\r\nUse it.",
                                      "files": ["SKILL.md", "run.py"]]

    private func scan(_ policy: String, findings: JSONValue = []) -> JSONValue {
        ["policy": .string(policy), "policy_reason": "Because.", "findings": findings]
    }

    private func review(_ respond: @escaping PagesFakeClient.Responder) -> (SkillReviewModel, PagesFakeClient) {
        let client = PagesFakeClient(respond)
        let model = SkillReviewModel(store: CapabilitiesStore(client: client), identifier: "pdf-tools", name: "PDF Tools", bot: "Wren",
                                     profile: "wren", message: "")
        return (model, client)
    }

    @Test func thePreviewIsPlainText() {
        let read = SkillPreview.read(preview, asked: "x")
        #expect(read.description == "Reads PDFs")
        #expect(read.instructions == "# PDF\nUse it.")
        #expect(read.files == ["SKILL.md", "run.py"])
        #expect(read.provenance == "Community · GitHub · example/skills")
    }

    @Test func theWorstFindingComesFirst() throws {
        let read = try #require(SkillScan.read(scan("ask", findings: [
            ["severity": "low", "category": "style", "file": "a.md", "line": 0, "description": "Small"],
            ["severity": "critical", "category": "remote_code", "file": "run.py", "line": 12, "description": "Downloads code"],
            ["severity": "low", "category": "other", "file": "", "line": 3, "description": ""],
        ])))
        #expect(read.findings.map(\.severity) == ["critical", "low", "low"])
        #expect(read.findings[0].detail == "remote code · run.py:12")
        #expect(read.findings[1].place == "a.md")
        #expect(read.groups.map(\.title) == ["Critical", "Low"])
    }

    @Test func anUnknownVerdictIsNeverAPass() { #expect(SkillScan.read(scan("maybe")) == nil && SkillScan.read([:]) == nil) }

    @Test func installWaitsForTheScanAndTheIdentifierItNamed() async {
        let preview = preview, scan = scan("allow")
        let (model, client) = review { $0.path.hasSuffix("preview") ? preview : scan }
        #expect(!model.canInstall)
        await model.load()
        #expect(model.canInstall && model.action == "Install")
        #expect(client.log.map { $0.query["identifier"] } == ["pdf-tools", "example/skills/pdf-tools"])
        #expect(client.log.allSatisfy { $0.method == "GET" && $0.query["profile"] == "wren" })
    }

    @Test func aBlockedSkillCannotBeInstalledAndAnAskNeedsASecondLook() async {
        let preview = preview, block = scan("block"), ask = scan("ask")
        let (blocked, _) = review { $0.path.hasSuffix("preview") ? preview : block }
        await blocked.load()
        #expect(!blocked.canInstall)
        let (asked, _) = review { $0.path.hasSuffix("preview") ? preview : ask }
        await asked.load()
        #expect(asked.canInstall && asked.action == "Install Anyway")
    }

    @Test func aRevokedHubSkillIsRefusedInHermesWords() async {
        let (model, client) = review { _ in throw httpError(409, "This skill was withdrawn.") }
        await model.load()
        #expect(model.refused == "This skill was withdrawn." && !model.canInstall)
        #expect(client.log.count == 1)
    }

    @Test(arguments: [404, 405, 502]) func aGatewayThatCannotLookStillInstalls(status: Int) async {
        let (model, client) = review { _ in throw httpError(status, "Not Found") }
        await model.load()
        #expect(model.canInstall && model.preview == nil && !model.scanFailed)
        #expect(client.log.count == 1)
    }

    @Test func aFailedScanSaysSo() async {
        let preview = preview
        let (model, _) = review { request in
            guard request.path.hasSuffix("preview") else { throw httpError(502, "Hub scan failed") }
            return preview
        }
        await model.load()
        #expect(model.scanFailed && model.canInstall)
    }
}
