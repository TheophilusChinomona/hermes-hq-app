import Foundation
import Testing
@testable import HermesHQNative

@MainActor
struct PhoneTaskChatsTests {
    private func account() -> GatewayAccount {
        GatewayAccount(id: UUID().uuidString, baseURL: URL(string: "https://example.com")!,
                       kind: .password, username: "fixture", label: "Demo")
    }

    @Test func onlyTaskLinksCreateRows() throws {
        let a = account(), b = account()
        let link = TodoChat(profile: "ivy", sessionId: "chat-a")
        var legacy = TodoTask(id: "old", title: "Release notes", status: "done")
        let unrelated = TodoTask(id: "other", title: "Task: Not linked", who: "bot", bot: "ivy")
        TaskChatLinks.remember(link, task: legacy.id, account: a)
        defer { UserDefaults.standard.removeObject(forKey: "tasks.chats." + a.id) }
        let rows = TaskChatLinks.rows([legacy, unrelated, legacy], account: a)
        let row = try #require(rows.first)
        #expect(rows.count == 1)
        #expect(row.title == "Task: Release notes")
        #expect(row.profile == "ivy" && row.id == "chat-a")
        #expect(row.taskRoute?.accountID == a.id && row.taskRoute?.taskID == "old")
        #expect(TaskChatLinks.matches(row, task: legacy, account: a))
        #expect(!TaskChatLinks.matches(row, task: legacy, account: b))
        #expect(TaskChatLinks.rows([legacy], account: b).isEmpty)

        // An authoritative null forgets a saved link, except while the save is owed.
        legacy.chatKnown = true
        #expect(TaskChatLinks.rows([legacy], account: a).isEmpty)
        TaskChatLinks.remember(link, task: legacy.id, account: a, unsaved: true)
        #expect(TaskChatLinks.rows([legacy], account: a).first?.id == "chat-a")
        legacy.chat = TodoChat(profile: "wren", sessionId: "new")
        #expect(!TaskChatLinks.matches(row, task: legacy, account: a))
        let moved = try #require(TaskChatLinks.rows([legacy], account: a).first)
        #expect(moved.profile == "wren" && moved.id == "new")
    }

    @Test func sessionIDsAreScopedByProfile() {
        let tasks = ["ivy", "wren"].map {
            TodoTask(id: $0, title: "Review", chat: .init(profile: $0, sessionId: "shared"))
        }
        let rows = TaskChatLinks.rows(tasks, account: account())
        #expect(Set(rows.map(\.profile)) == ["ivy", "wren"])
    }

    @Test func hiddenOwnersAndUnrelatedSessionsStayOut() {
        let tasks = ["ivy", "wren"].map {
            TodoTask(id: $0, title: "Review", chat: .init(profile: $0, sessionId: "shared"))
        }
        var rows = TaskChatLinks.rows(tasks, account: account())
        rows.append(SessionSummary(id: "tile", profile: "ivy", title: "Task: Ignore", preview: nil,
                                   lastActive: nil, source: nil, unread: true, isRunning: false))
        var state = SessionUnreadState()
        state.setReply(true, profile: "wren", id: "shared")
        let visible = TaskChatLinks.visible(rows, owners: ["ivy"], unread: state)
        #expect(visible.map(\.id) == ["shared"])
        #expect(visible.first?.unread == false)
        #expect(TaskChatLinks.visible(rows, owners: ["wren"], unread: state).first?.unread == true)
    }

    @Test func linkedChatsRespectBotPlacementAndKeepSearchAndBadges() throws {
        let profile = UUID().uuidString
        let tasks = (1...8).map { index in
            TodoTask(id: "task-\(index)", title: "Proof \(index)", chat: .init(profile: profile, sessionId: "chat-\(index)"))
        }
        var linked = TaskChatLinks.rows(tasks, account: account())
        try #require(linked.count == 8)
        linked[0].unread = true
        var lists = BotsViewController.ChatLists()
        lists.addTaskChats(linked, query: "")
        #expect(lists.unreadOwners.contains(profile))
        #expect(lists.pick(profile).shown.isEmpty)
        #expect(lists.pick(profile).more == 0)
        #expect(lists.pick(profile, shortcutsOnly: true).shown.isEmpty)

        lists.pageChoice = BotChatsChoice(mode: .pinned, count: 2)
        #expect(lists.pick(profile).shown.isEmpty)
        lists.pageChoice = BotChatsChoice(mode: .active, count: 2)
        #expect(lists.pick(profile).shown == [linked[0]])
        lists.pageChoice = .standard
        let recent = SessionSummary(id: "recent", profile: profile, title: "Notes", preview: nil,
                                    lastActive: .distantFuture, source: nil, unread: false, isRunning: false)
        lists.automatic[profile, default: []].append(recent)
        let picked = lists.pick(profile)
        #expect(picked.shown.count == 2 && picked.shown.first == recent && picked.shown.last?.taskRoute != nil)
        #expect(picked.more == 7)
        #expect(lists.pick(profile, shortcutsOnly: true).shown.isEmpty)

        var search = BotsViewController.ChatLists(shortcuts: [profile: [recent]])
        search.addTaskChats(linked, query: "proof 7")
        #expect(search.pick(profile).shown == [recent])
        #expect(search.pick(profile, shortcutsOnly: true).shown.map(\.id) == ["recent", "chat-7"])
    }

    @Test func drawerListsTaskChatsOnlyForSearchAndUnread() throws {
        let tasks = (1...3).map { index in
            TodoTask(id: "task-\(index)", title: "Proof \(index)", chat: .init(profile: "ivy", sessionId: "chat-\(index)"))
        }
        var linked = TaskChatLinks.rows(tasks, account: account())
        let first = try #require(linked.firstIndex { $0.id == "chat-1" })
        linked[first].unread = true
        func ids(_ filter: DrawerChatFilter?, _ query: String) -> [String] {
            BotChatsDrawerRules.taskChats(linked, filter: filter, query: query).map(\.id)
        }
        #expect(ids(nil, "").isEmpty)
        #expect(ids(nil, "proof 2") == ["chat-2"])
        #expect(ids(.unread, "") == ["chat-1"])
        #expect(ids(.unread, "proof 2").isEmpty)
        #expect(ids(.working, "").isEmpty && ids(.archived, "proof").isEmpty)
    }

    @Test func unreadSurvivesSelectionRefreshAndRelaunch() throws {
        var state = SessionUnreadState()
        let oldData = try JSONEncoder().encode(state)
        #expect(!String(decoding: oldData, as: UTF8.self).contains("unseenReplies"))
        state = try JSONDecoder().decode(SessionUnreadState.self, from: oldData)
        let a = SidebarSessionRow(id: "a", profile: "ivy", lastActive: 10, messageCount: 4, unread: false)
        let b = SidebarSessionRow(id: "b", profile: "ivy", lastActive: 20, messageCount: 6, unread: false)
        state.observe([a, b])
        let first = state.setReply(true, profile: "ivy", id: "a")
        let duplicate = state.setReply(true, profile: "ivy", id: "a")
        #expect(first && !duplicate)
        state.setReply(true, profile: "ivy", id: "b")
        state.setReply(true, profile: "wren", id: "a")
        state.opened(a, clearServerLocally: false) // Absorbed by the last selection on refresh.
        var stale = a
        stale.lastReadAt = 15
        state.absorbGatewayReads([stale], previous: [:])
        let data = try JSONEncoder().encode(state)
        state = try JSONDecoder().decode(SessionUnreadState.self, from: data)
        #expect(state.isUnread(a, selected: true, running: true))
        #expect(!SessionUnreadState().isUnread(a))
        state.setReply(false, profile: "ivy", id: "a")
        #expect(!state.isUnread(a))
        #expect(state.isUnread(b))
        #expect(state.hasReply(profile: "wren", id: "a"))
        state.setReply(false, profile: "ivy", id: "b")
        state.setReply(false, profile: "wren", id: "a")
        #expect(state.unseenReplies == nil)
    }

    @Test func childBadgeSurvivesAnotherTurnWithoutMarkingMainChat() {
        var bot = Bot(id: "ivy", name: "Ivy", role: nil, preview: nil, lastActive: nil, isWorking: true,
                      unread: false, pinned: true, pinOrder: 1, sectionName: nil, hidden: false,
                      canonicalSessionId: "main", head: nil)
        #expect(!BotList.showsUnread(bot))
        bot.hasUnreadReply = true
        #expect(BotList.showsUnread(bot))
        #expect(!bot.unread)
    }
}
