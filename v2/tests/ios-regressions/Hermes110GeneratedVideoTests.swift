import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes 1.1.0 generated video and Make a Video", .serialized)
@MainActor
struct Hermes110GeneratedVideoTests {
    private let style = ChatStyleCache.shared.style(for: .large)

    // MARK: The tool's answer

    private func info(_ result: JSONValue?, args: [String: JSONValue] = [:], running: Bool = false) -> GeneratedImageInfo? {
        GeneratedImageInfo.from(tool: "video_generate", args: args, result: result, running: running)
    }

    @Test func aClipFromAnAddressOrAFile() throws {
        let hosted = try #require(info(["success": true, "video": "https://media.example.com/walk.mp4", "aspect_ratio": "9:16"]))
        #expect(hosted.isVideo && hosted.source == "https://media.example.com/walk.mp4" && hosted.aspect == .portrait)
        #expect(hosted.name == "walk.mp4")
        let local = try #require(info(.string(#"{"success": true, "video": "/home/otto/.hermes/cache/videos/walk.mp4"}"#),
                                      args: ["aspect_ratio": "1:1"]))
        #expect(local.source == "/home/otto/.hermes/cache/videos/walk.mp4" && local.aspect == .square)
    }

    @Test func aFailedCallShowsNoCard() {
        #expect(info(["success": false, "video": nil, "error": "No provider"]) == nil)
        #expect(info(["success": true]) == nil)
        #expect(info(nil) == nil)
        #expect(info(nil, running: true)?.isVideo == true)
        #expect(info(nil, running: true)?.source == nil)
    }

    @Test func picturesAreUnchanged() {
        let picture = GeneratedImageInfo.from(tool: "image_generate", args: [:], result: ["success": true, "image": "/tmp/a.png"], running: false)
        #expect(picture?.isVideo == false && picture?.source == "/tmp/a.png")
        #expect(GeneratedImageInfo.from(tool: "terminal", args: [:], result: ["video": "/tmp/a.mp4"], running: false) == nil)
    }

    @Test func theCacheKeepsAClip() throws {
        for (aspect, video) in [(GeneratedImageInfo.Aspect.landscape, true), (.square, true), (.portrait, true), (.portrait, false)] {
            let info = GeneratedImageInfo(source: "/tmp/a", aspect: aspect, success: true, isVideo: video)
            var w = BinaryWriter()
            AttachmentCoding.write(info, into: &w)
            var r = BinaryReader(w.data)
            #expect(try AttachmentCoding.readGenerated(&r) == info)
        }
    }

    // MARK: In the chat

    private func rows(_ clips: [String], reply: String) -> [ChatRow] {
        var stored: [JSONValue] = [
            ["role": "user", "content": "Make a clip.", "row_id": 1, "timestamp": 1_793_474_859],
            ["role": "assistant", "content": "", "row_id": 2, "timestamp": 1_793_474_895, "tool_calls": .array(clips.indices.map { i in
                ["id": .string("v\(i)"), "type": "function", "function": ["name": "video_generate", "arguments": "{}"]]
            })],
        ]
        for (i, clip) in clips.enumerated() {
            stored.append(["role": "tool", "tool_name": "video_generate", "tool_call_id": .string("v\(i)"), "row_id": .number(Double(3 + i)),
                           "content": .string(#"{"success": true, "video": "\#(clip)"}"#), "timestamp": 1_793_475_096])
        }
        stored.append(["role": "assistant", "content": .string(reply), "row_id": 50, "timestamp": 1_793_475_100])
        let page = Hydration.fold(stored, pageSeq: 1)
        var generated: [String: [String: GeneratedImageInfo]] = [:]
        for (id, meta) in page.meta { for (tid, d) in meta.tools { if let g = d.generatedImage { generated[id, default: [:]][tid] = g } } }
        var input = ChatRowBuilder.Input(messages: page.messages, isRunning: false, botName: "Otto", expanded: [])
        input.media = ChatMediaSnapshot(attachments: [:], generated: generated, context: MediaContext(accountId: "a", profile: "otto"))
        return ChatRowBuilder.build(input)
    }

    private func bubbles(_ rows: [ChatRow]) -> [BubbleRow] {
        rows.compactMap { if case .bubble(let b) = $0.kind, !b.mine { b } else { nil } }
    }

    @Test func eachClipIsItsOwnPlayableCard() {
        let found = bubbles(rows(["/tmp/one.mp4", "/tmp/two.mp4"], reply: "Both are ready.")).filter { $0.text.contains("#media:") }
        #expect(found.count == 2)
        #expect(found.allSatisfy { $0.media.isEmpty }, "never in a stack of photos")
        for bubble in found {
            #expect(MarkdownRenderer.render(bubble.text, style: style, filePaths: true, pageCards: true).blocks.contains { if case .videoCard = $0 { true } else { false } })
        }
    }

    @Test func theReplyDoesntRepeatTheClip() {
        let clip = GeneratedImageInfo(source: "/tmp/one.mp4", aspect: .landscape, success: true, isVideo: true)
        let text = ChatMediaRows.droppingEchoes("Here it is.\n\n[Watch](/tmp/one.mp4)\n\nMEDIA:/tmp/one.mp4\n\n![Cover](/tmp/cover.png)",
                                                generated: ["v": clip])
        #expect(text.contains("Here it is."))
        #expect(!text.contains("one.mp4"))
        #expect(text.contains("![Cover](/tmp/cover.png)"), "a picture beside the clip stays")
    }

    // MARK: Make a Video

    @Test func everyKindAsksForItsFiles() {
        #expect(VideoStarter.missing(.animate, have: [:]) == [.picture: 1])
        #expect(VideoStarter.missing(.frames, have: [.picture: 1]) == [.picture: 1])
        #expect(VideoStarter.missing(.storyboard, have: [:]).isEmpty, "pictures are optional")
        #expect(VideoStarter.missing(.star, have: [.picture: 1]).isEmpty)
        #expect(VideoStarter.missing(.talking, have: [.picture: 1]) == [.audio: 1])
        #expect(VideoStarter.missing(.edit, have: [.clip: 1]).isEmpty)
        #expect(VideoStarter.room(.star, media: .picture) == 2)
        #expect(VideoStarter.room(.star, media: .audio) == 0)
    }

    @Test func thePromptIsPlainWords() {
        let words = VideoStarter.prompt(.frames, idea: "  The sun sets. ", seconds: 8, shape: .tall, pictures: 2)
        #expect(words.hasPrefix("Make a video with your video tool: tall (9:16), about 8 seconds long."))
        #expect(words.contains("first attached picture as the first frame"))
        #expect(words.contains("What should happen: The sun sets."))
        let talking = VideoStarter.prompt(.talking, idea: "", seconds: 8, shape: .any, pictures: 1)
        #expect(!talking.contains("seconds long"), "the speech sets the length")
        #expect(!VideoStarter.prompt(.edit, idea: "", seconds: nil, shape: .wide, pictures: 0).contains("16:9"))
        #expect(VideoStarter.prompt(.storyboard, idea: "A door", seconds: nil, shape: .any, pictures: 20).contains("first 8 attached pictures"))
        for kind in VideoStarter.Kind.allCases {
            let text = VideoStarter.prompt(kind, idea: "A walk", seconds: nil, shape: .any, pictures: 1)
            #expect(!text.contains("video_generate") && !text.hasPrefix("/"), "words for the bot, never a tool call")
        }
    }

    @Test func theDraftStays() {
        #expect(VideoStarter.adding("Make it.", to: "") == "Make it.")
        #expect(VideoStarter.adding("Make it.", to: "For the shop") == "For the shop\nMake it.")
        #expect(VideoStarter.adding("Make it.", to: "For the shop\n") == "For the shop\nMake it.")
    }

    @Test func aVideoCanBeWordsAlone() {
        #expect(VideoStarter.problem(.words, idea: " \n", have: [:]) == "Describe the video.")
        #expect(VideoStarter.problem(.words, idea: "A fox runs", have: [:]) == nil)
        #expect(VideoStarter.problem(.storyboard, idea: "- ", have: [.picture: 2]) == "Describe the video.")
        #expect(VideoStarter.problem(.animate, idea: "A fox runs", have: [:]) == "Choose a file for each part.")
        #expect(VideoStarter.problem(.animate, idea: "", have: [.picture: 1]) == nil)
        let words = VideoStarter.prompt(.words, idea: "A fox runs", seconds: 4, shape: .wide, pictures: 0)
        #expect(words.contains("What should happen: A fox runs") && !words.contains("attached"))
    }

    @Test func aStoryboardIsTypedShots() {
        let words = VideoStarter.prompt(.storyboard, idea: "- A door opens\n\n2) A cat walks in\n3. 4 mice run", seconds: nil, shape: .any, pictures: 0)
        #expect(words.contains("in order:\n1. A door opens\n2. A cat walks in\n3. 4 mice run\n"))
        #expect(!words.contains("attached") && !words.contains("What should happen"))
        #expect(VideoStarter.prompt(.storyboard, idea: "A door", seconds: nil, shape: .any, pictures: 1).contains("picture for the first scene"))
    }

    // MARK: A clip on the web

    @Test func aWebClipIsOneWholeVideoFile() throws {
        for type in ["video/mp4", "Video/QuickTime", "application/mp4", "application/octet-stream", nil] as [String?] {
            #expect(RemoteImageFetcher.isAcceptableVideoMIME(type))
        }
        for type in ["application/vnd.apple.mpegurl", "video/mpegurl", "text/html", "image/png"] {
            #expect(!RemoteImageFetcher.isAcceptableVideoMIME(type))
        }
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        try Data("#EXTM3U\nhttps://10.0.0.1/a.ts".utf8).write(to: file)
        #expect(RemoteImageFetcher.isPlaylist(file), "whatever it was called, a playlist is never played")
        try Data([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]).write(to: file)
        #expect(!RemoteImageFetcher.isPlaylist(file))
    }

    @Test func aWebClipIsNeverFetchedFromAPrivateAddress() async throws {
        let address = try #require(URL(string: "https://10.0.0.1/walk.mp4"))
        await #expect(throws: RemoteImageError.refused) { _ = try await RemoteVideoFiles.file(address) { _ in } }
        let one = try #require(URL(string: "https://media.example.com/a?file=1")), two = try #require(URL(string: "https://media.example.com/a?file=2"))
        #expect(RemoteVideoFiles.place(one) != RemoteVideoFiles.place(two))
        #expect(RemoteVideoFiles.place(one).pathExtension == "mp4")
    }

    // MARK: Whether to offer it

    private static func toolset(_ name: String, enabled: Bool, configured: Bool) -> JSONValue {
        ["name": .string(name), "label": .string(name), "description": "", "enabled": .bool(enabled), "configured": .bool(configured), "tools": []]
    }

    @Test func offeredOnlyWhereTheToolIs() async throws {
        let client = BotsFakeGatewayClient()
        let bot = "ivy-\(UUID().uuidString)", account = client.account.id
        let shared = VideoToolAvailability.shared
        let rows: JSONValue = [Self.toolset("video_gen", enabled: true, configured: false)]
        client.onREST { _, _, _, _ in try rows.encoded() }
        #expect(shared.state(account: account, profile: bot) == .hidden, "nothing before it is read")
        await shared.refresh(client: client, profile: bot)
        #expect(shared.state(account: account, profile: bot) == .needsSetup)
        await shared.refresh(client: client, profile: bot)
        #expect(client.restCalls.count == 1, "read once in five minutes")

        shared.forget(account: account, profile: bot)
        client.onREST { _, _, _, _ in throw URLError(.timedOut) }
        await shared.refresh(client: client, profile: bot)
        #expect(shared.state(account: account, profile: bot) == .needsSetup, "a failed read keeps what was known")

        shared.forget(account: account, profile: bot)
        client.onREST { _, _, _, _ in throw HTTPError(status: 404, body: nil) }
        await shared.refresh(client: client, profile: bot)
        #expect(shared.state(account: account, profile: bot) == .hidden)
    }

    @Test func anOlderHermesHasNoRow() {
        let other = [Self.toolset("image_gen", enabled: true, configured: true)].compactMap(Toolset.read)
        #expect(VideoToolAvailability.state(in: other) == .hidden)
        #expect(VideoToolAvailability.state(in: [Self.toolset("video_gen", enabled: true, configured: true)].compactMap(Toolset.read)) == .ready)
        #expect(VideoToolAvailability.state(in: [Self.toolset("video_gen", enabled: false, configured: true)].compactMap(Toolset.read)) == .needsSetup)
    }
}
