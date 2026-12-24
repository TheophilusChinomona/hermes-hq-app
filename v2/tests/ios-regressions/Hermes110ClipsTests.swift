import Foundation
import Synchronization
import Testing
import UIKit
@testable import HermesHQNative

@Suite("Hermes 1.1.0 audio and video for the model", .serialized)
@MainActor
struct Hermes110ClipsTests {
    // MARK: Which files

    private func draft(_ name: String, kind: DraftAttachment.Kind = .file, bytes: Int64 = 3) -> DraftAttachment {
        DraftAttachment(id: UUID().uuidString, kind: kind, name: name, localFile: "x/\(name)", byteSize: bytes,
                        typeIdentifier: "public.data", upload: .waiting)
    }

    @Test func onlyClipsHermesReads() {
        #expect(ClipAttachments.isClip(draft("walk.mov")))
        #expect(ClipAttachments.isClip(draft("song.MP3")))
        #expect(!ClipAttachments.isClip(draft("memo.caf")))
        #expect(!ClipAttachments.isClip(draft("report.pdf")))
        #expect(!ClipAttachments.isClip(draft("photo.jpg", kind: .image)))
        #expect(!ClipAttachments.isClip(draft("long.mp4", bytes: ClipAttachments.maxBytes + 1)))
        var memo = draft("memo.m4a")
        memo.isLinkedMemo = true
        #expect(!ClipAttachments.isClip(memo))
    }

    // MARK: Reading a turn back

    @Test func hintsBecomeAttachments() {
        let stored = """
        What happens here?

        [Video attached at: /home/otto/media/walk.mp4 | 8s]
        [Video frames from walk.mp4]
        [screenshot]
        [screenshot detail=low]
        [audio omitted: not kept in saved history]
        """
        let lifted = AttachmentHydration.liftText(stored)
        #expect(lifted.text == "What happens here?")
        #expect(lifted.attachments.map(\.gatewayPath) == ["/home/otto/media/walk.mp4"])
        #expect(lifted.attachments.first?.kind == .file)
        #expect(Hydration.userDisplayKey(stored) == Hydration.userDisplayKey("What happens here?"))
    }

    @Test func pathNotesAndTheCaptionGo() {
        let note = "[The user attached an audio file at: /home/otto/media/a b.mp3]\n\nWhat's in this attachment?"
        let lifted = AttachmentHydration.liftText(note)
        #expect(lifted.text.isEmpty)
        #expect(lifted.attachments.map(\.gatewayPath) == ["/home/otto/media/a b.mp3"])
        #expect(Hydration.userDisplayKey(note) == Hydration.userDisplayKey(ClipAttachments.defaultQuestion))
    }

    @Test func yourOwnWordsStay() {
        let words = "I wrote [Video notes] and a list:\n\n[screenshot]"
        #expect(AttachmentHydration.liftText(words).text == words)
        #expect(ClipAttachments.lift("What's in this attachment?").text == "What's in this attachment?")
    }

    @Test func clipsAloneSendHermesCaption() {
        #expect(AttachmentSender.promptText(typed: " ", fileRefs: [], hasImages: false, hasClips: true) == ClipAttachments.defaultQuestion)
        #expect(AttachmentSender.promptText(typed: "", fileRefs: [], hasImages: true, hasClips: true) == AttachmentSender.defaultQuestion)
        #expect(AttachmentSender.promptText(typed: "", fileRefs: [], hasImages: false).isEmpty)
    }

    // MARK: Sending

    private struct Setup { let h: ChatHarness; let s: LiveChatSession; let center: AttachmentCenter; let clip: DraftAttachment }

    private func setup(authority: Bool = false) async throws -> Setup {
        let h = try ChatHarness()
        try h.setPage("24", "perf-page-latest-24.json")
        let s = h.make()
        let center = AttachmentCenter(account: h.client.account, client: h.client)
        center.debugReset()
        AttachmentCenter.debugRegister(center)
        #expect(await h.open())
        if authority { h.client.setReady(["heartbeat": true, "replay_epoch": "fixture-epoch", "session_authority": true]) }
        let id = UUID().uuidString
        _ = try center.staging.write(Data("xyz".utf8), id: id, name: "walk.mp4")
        let clip = DraftAttachment(id: id, kind: .file, name: "walk.mp4", localFile: "\(id)/walk.mp4", byteSize: 3, typeIdentifier: "public.mpeg-4",
                                   upload: .uploaded(path: "/r/.dispatch-attachments/\(id)/walk.mp4", folder: "/r/.dispatch-attachments/\(id)"))
        center.add(clip, scope: s.draftScope, profile: "default")
        return Setup(h: h, s: s, center: center, clip: clip)
    }

    private nonisolated static func answer(_ method: String, _ params: JSONValue, resume: JSONValue) -> JSONValue {
        switch method {
        case "session.resume", "session.activate": resume
        case "media.attach": ["attached": true, "kind": "video", "path": params["path"] ?? .null]
        case "media.attach_bytes": ["attached": true, "kind": "video", "path": "/home/otto/cache/images/clip_1.mp4", "mime": "video/mp4"]
        case "file.attach": ["attached": true, "path": "/home/att/walk.mp4", "ref_text": "@file:/home/att/walk.mp4", "uploaded": true]
        case "image.detach": ["detached": true, "count": 0]
        case "prompt.submit": ["status": "streaming", "user_row_id": 5000]
        default: [:]
        }
    }

    private func order(_ h: ChatHarness) -> [String] {
        let shown: Set<String> = ["media.attach", "media.attach_bytes", "file.attach", "image.detach", "prompt.submit"]
        return h.client.calls.map(\.method).filter { shown.contains($0) }
    }

    @Test func aPlainChatQueuesTheUploadedPath() async throws {
        let t = try await setup()
        let resume = try ChatFixtures.json("perf-resume.json")["result"]!
        t.h.client.onCall { method, params in Self.answer(method, params, resume: resume) }
        t.s.send("look", attachments: t.center.takeForSend(t.s.draftScope).attachments)
        #expect(await waitUntil { t.h.lastUser?.isPending == false })
        #expect(order(t.h) == ["media.attach", "prompt.submit"])
        #expect(t.h.client.calls("media.attach").first?.params["path"]?.string == t.clip.gatewayPath)
        #expect(t.h.client.calls("prompt.submit").first?.params["text"] == "look")
    }

    @Test func anAuthorityTakesItWithTheSend() async throws {
        let t = try await setup(authority: true)
        let resume = try ChatFixtures.json("perf-resume.json")["result"]!
        t.h.client.onCall { method, params in Self.answer(method, params, resume: resume) }
        t.s.send("", attachments: t.center.takeForSend(t.s.draftScope).attachments)
        #expect(await waitUntil { t.h.lastUser?.isPending == false })
        #expect(order(t.h) == ["media.attach_bytes", "prompt.submit"])
        let submit = try #require(t.h.client.calls("prompt.submit").first)
        #expect(submit.params["attachments"] == [["path": "/home/otto/cache/images/clip_1.mp4", "mime": "video/mp4"]])
        #expect(submit.params["text"]?.string == ClipAttachments.defaultQuestion)
    }

    @Test func photosKeepTheirPlacesOnAFullSend() async throws {
        let t = try await setup(authority: true)
        for n in 1...ClipAttachments.authorityLimit {
            let id = UUID().uuidString
            _ = try t.center.staging.write(Data("xyz".utf8), id: id, name: "p\(n).png")
            t.center.add(DraftAttachment(id: id, kind: .image, name: "p\(n).png", localFile: "\(id)/p\(n).png", byteSize: 3, pixelWidth: 3, pixelHeight: 3,
                                         typeIdentifier: "public.png", upload: .uploaded(path: "/r/\(id)/p\(n).png", folder: "/r/\(id)")),
                         scope: t.s.draftScope, profile: "default")
        }
        let resume = try ChatFixtures.json("perf-resume.json")["result"]!
        t.h.client.onCall { method, params in
            if method == "image.attach_bytes" {
                return ["attached": true, "path": .string("/home/otto/cache/images/" + (params["filename"]?.string ?? "")), "mime": "image/png"]
            }
            return Self.answer(method, params, resume: resume)
        }
        t.s.send("look", attachments: t.center.takeForSend(t.s.draftScope).attachments)
        #expect(await waitUntil { t.h.lastUser?.isPending == false })
        #expect(order(t.h) == ["file.attach", "prompt.submit"])
        let submit = try #require(t.h.client.calls("prompt.submit").first)
        #expect(submit.params["attachments"]?.array?.count == ClipAttachments.authorityLimit)
        #expect(submit.params["text"]?.string?.hasPrefix("@file:/home/att/walk.mp4") == true)
    }

    @Test(arguments: [-32601, 4016, 4000])
    func anOlderGatewayGetsAFileOnce(code: Int) async throws {
        let t = try await setup()
        let resume = try ChatFixtures.json("perf-resume.json")["result"]!
        t.h.client.onCall { method, params in
            if method == "media.attach" { throw RPCError(code: code, message: "no", data: nil) }
            return Self.answer(method, params, resume: resume)
        }
        t.s.send("look", attachments: t.center.takeForSend(t.s.draftScope).attachments)
        #expect(await waitUntil { t.h.lastUser?.isPending == false })
        #expect(order(t.h) == ["media.attach", "file.attach", "prompt.submit"])
        #expect(t.h.client.calls("prompt.submit").first?.params["text"] == "@file:/home/att/walk.mp4\n\nlook")
    }

    @Test func anAuthorityWithoutTheMethodGetsAFile() async throws {
        let t = try await setup(authority: true)
        let resume = try ChatFixtures.json("perf-resume.json")["result"]!
        t.h.client.onCall { method, params in
            if method == "media.attach_bytes" { throw RPCError(code: 4001, message: "session not found", data: nil) }
            return Self.answer(method, params, resume: resume)
        }
        t.s.send("look", attachments: t.center.takeForSend(t.s.draftScope).attachments)
        #expect(await waitUntil { t.h.lastUser?.isPending == false })
        #expect(order(t.h) == ["media.attach_bytes", "media.attach_bytes", "file.attach", "prompt.submit"])
        #expect(t.h.client.calls("prompt.submit").first?.params["attachments"] == nil)
    }

    @Test func aStaleSubmitQueuesItAgain() async throws {
        let t = try await setup()
        let resume = try ChatFixtures.json("perf-resume.json")["result"]!
        let submits = Mutex(0)
        t.h.client.onCall { method, params in
            if method == "prompt.submit", submits.withLock({ $0 += 1; return $0 }) == 1 {
                throw RPCError(code: 4001, message: "session not found", data: nil)
            }
            return Self.answer(method, params, resume: resume)
        }
        t.s.send("look", attachments: t.center.takeForSend(t.s.draftScope).attachments)
        #expect(await waitUntil { t.h.lastUser?.isPending == false })
        #expect(order(t.h) == ["media.attach", "prompt.submit", "media.attach", "prompt.submit"])
    }
}
