import Foundation
import Synchronization
import Testing
@testable import HermesHQNative

/// A new chat is made by its first message. Choosing a model before that used to wait for a chat nothing was making.
@MainActor @Suite("Choosing a model in a new chat", .serialized)
struct DraftModelTests {
    let client = FakeGatewayClient()
    let script = MenusScript()
    let ui = MenusSwitchUI()

    func draft(create: @escaping @Sendable (Int) async throws -> String = { _ in "20261222_090000_draft001" })
        -> (LiveChatSession, ModelSwitcher, attempts: DraftAttempts) {
        let script = script, attempts = DraftAttempts(), runtime = String(UUID().uuidString.prefix(8)).lowercased()
        client.onCall { method, params in try await script.answer(method, params) }
        script.on("model.options") { _, _ in MenusFixtureChat.options }
        script.on("config.get") { _, _ in ["value": "medium"] }
        script.on("session.resume") { _, _ in
            ["session_id": .string(runtime), "session_key": "20261222_090000_draft001",
             "info": ["model": "claude-sonnet-5", "provider": "anthropic"]]
        }
        script.on("prompt.submit") { _, _ in ["status": "streaming"] }
        let account = GatewayAccount(id: "draft-model-\(UUID().uuidString)", baseURL: URL(string: "http://127.0.0.1:9729")!,
                                     kind: .password, username: "tester", label: "fixture")
        let chat = LiveChatSession(client: client, account: account, profile: "ivy", storedSessionId: nil,
                                   title: "New Chat", head: nil, cache: makeTempCache(),
                                   resolveSessionId: { try await create(attempts.next()) }, startsNew: true, frameMode: .manual)
        chat.opensOnFirstSend = true
        chat.connection = .ready
        let prefs = ModelPrefs(accountId: account.id, defaults: UserDefaults(suiteName: "draft-model-\(UUID().uuidString)")!)
        return (chat, ModelSwitcher(context: ModelMenuContext(chat: chat, prefs: prefs), ui: ui), attempts)
    }

    let pick = ModelChoice(id: "gpt-5.5", name: "GPT-5.5", provider: "openai-codex")

    @Test func thePickMakesTheChatAndIsSavedBeforeAnyMessage() async throws {
        let (chat, switcher, attempts) = draft()
        chat.start()
        _ = try await switcher.context.load()
        #expect(await switcher.switchModel(pick))
        #expect(ui.failures.isEmpty)
        #expect(attempts.value == 1)
        #expect(client.calls("config.set").first?.params["value"] == "gpt-5.5 --provider openai-codex")
        #expect(chat.modelState.model == "gpt-5.5" && chat.modelState.provider == "openai-codex")
        #expect(switcher.context.hasCatalog, "the models read before the chat had an id still answer")
        #expect(client.calls("prompt.submit").isEmpty)
        // Still the unsent draft, with its Bot and project choices, also after leaving and coming back.
        #expect(chat.opensOnFirstSend && chat.messages.isEmpty)
        #expect(chat.voiceHistoryAuthorized)
        chat.stopObserving()
        chat.start()
        #expect(chat.opensOnFirstSend && !chat.started)
        chat.stopObserving()
    }

    @Test func theFirstMessageGoesToTheSameChat() async {
        let (chat, switcher, attempts) = draft()
        chat.start()
        #expect(await switcher.switchModel(pick))
        chat.send("Draw a poster")
        #expect(await waitUntil { client.calls("prompt.submit").count == 1 })
        #expect(attempts.value == 1, "one chat on the gateway, not two")
        #expect(!chat.opensOnFirstSend)
        chat.stopObserving()
    }

    @Test func thinkingCanBeChosenFirstToo() async {
        let (chat, switcher, attempts) = draft()
        chat.start()
        #expect(await switcher.setReasoning("high"))
        #expect(attempts.value == 1 && ui.failures.isEmpty)
        #expect(chat.modelState.reasoningEffort == "high")
        chat.stopObserving()
    }

    @Test func aFailedCreateSaysWhyKeepsTheDraftAndCanBeTriedAgain() async {
        let (chat, switcher, attempts) = draft { attempt in
            if attempt == 1 { throw RPCError(code: 5000, message: "The gateway is busy.", data: nil) }
            return "20261222_090000_draft001"
        }
        chat.start()
        #expect(await switcher.switchModel(pick) == false)
        #expect(ui.failures == ["The gateway is busy."])
        #expect(ui.notices.last == "<hidden>")
        #expect(chat.openError == nil && chat.opensOnFirstSend)
        #expect(await switcher.switchModel(pick))
        #expect(attempts.value == 2)
        chat.stopObserving()
    }

    @Test func changingTheProjectKeepsThePickAndShowsIt() async {
        let (chat, switcher, _) = draft()
        #expect(SessionDraft.choices(on: chat, earlier: ["model": "earlier"]) == ["model": "earlier"])
        #expect(await switcher.switchModel(pick))
        let picked = SessionDraft.choices(on: chat, earlier: [:])
        #expect(picked["model"] == "gpt-5.5" && picked["provider"] == "openai-codex")
        let start = SessionDraft.merge(picked, into: ["model": "claude-haiku-4-5", "provider": "anthropic"])
        #expect(start["model"] == "gpt-5.5" && start["provider"] == "openai-codex")
        #expect(SessionDraft.merge(["model": "a"], into: ["model": "b", "provider": "c"]) == ["model": "a"])
        let (next, _, attempts) = draft()
        SessionDraft.show(start, on: next)
        #expect(next.modelState.model == "gpt-5.5" && next.modelState.provider == "openai-codex")
        #expect(attempts.value == 0, "showing a choice makes no chat")
    }
}

nonisolated final class DraftAttempts: Sendable {
    private let count = Mutex(0)
    var value: Int { count.withLock { $0 } }
    func next() -> Int { count.withLock { $0 += 1; return $0 } }
}
