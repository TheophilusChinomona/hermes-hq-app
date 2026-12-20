import UIKit

/// Hermes emits @session:profile/id or, within the current profile, @session:id.
/// Keep the target in the message's gateway. Never interpret it as an external URL.
nonisolated struct SessionReference: Equatable {
    static let prefix = "#session/"
    private static let token = #"(?:(?:[A-Za-z0-9_-]{1,160})/)?[A-Za-z0-9_-]{1,160}"#
    private static let bare = try! NSRegularExpression(
        pattern: #"(?<![^\s(\[{"'“‘])@session:("# + token + #")(?=[.,;:!?\)\]}"'”’]*(?:\s|\z))"#)
    let profile: String?
    let id: String
    var label: String { profile.map { "Open chat · @\($0)" } ?? "Open chat" }

    init?(_ destination: String) {
        let value: String
        if destination.hasPrefix(Self.prefix), let decoded = destination.dropFirst(Self.prefix.count).removingPercentEncoding {
            value = decoded
        } else if destination.hasPrefix("@session:") {
            value = String(destination.dropFirst("@session:".count))
        } else { return nil }
        guard value.utf8.count <= 321,
              value.range(of: "^" + Self.token + #"\z"#, options: .regularExpression) != nil else { return nil }
        let parts = value.split(separator: "/")
        profile = parts.count == 2 ? String(parts[0]) : nil
        id = String(parts.last!)
    }

    var url: URL { URL(string: Self.prefix + (profile.map { $0 + "/" } ?? "") + id)! }

    static func link(in text: NSMutableAttributedString, color: UIColor) {
        guard text.string.contains("@session:") else { return }
        let source = text.string as NSString
        for match in bare.matches(in: text.string, range: NSRange(location: 0, length: text.length)).reversed() {
            let range = match.range
            var occupied = false
            text.enumerateAttributes(in: range) { attrs, _, stop in
                if attrs[.chatLink] != nil || attrs[.markdownDestination] != nil ||
                    attrs[.inlineCodeBox] != nil || attrs[.mathFormula] != nil {
                    occupied = true
                    stop.pointee = true
                }
            }
            guard !occupied, let ref = SessionReference(source.substring(with: range)) else { continue }
            var attrs = text.attributes(at: range.location, effectiveRange: nil)
            attrs[.chatLink] = ref.url
            attrs[.chatCopy] = source.substring(with: range)
            attrs[.foregroundColor] = color
            attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
            text.replaceCharacters(in: range, with: NSAttributedString(string: ref.label, attributes: attrs))
        }
    }
}

extension ChatMenus {
    func openSessionReference(_ url: URL) {
        guard let screen, !actionInFlight else { return }
        guard let ref = SessionReference(url.absoluteString), let app = host as? AppModel, let live,
              !live.account.isOpenClaw, live.linkedDraftScope == nil, !isTaskChat, !(session is ChatRoomSurface),
              app.client === live.client, app.account?.id == live.account.id else {
            screen.showNotice("This chat link isn’t available here.")
            return
        }
        let profile = ref.profile ?? (live.profile.isEmpty ? "default" : live.profile)
        let target = RouteSession(client: live.client, profile: profile, stored: ref.id)
        if target.matches(live) { screen.landOnNewestReply(); return }
        guard app.routeBots.contains(where: { $0.id == profile }) else {
            screen.showNotice("This Bot isn’t available on this gateway.")
            return
        }
        actionInFlight = true
        Task { @MainActor [weak self, weak screen, weak app] in
            let result = await target.verify(timeout: 10)
            guard let self else { return }
            self.actionInFlight = false
            guard let screen, screen.menus === self, let app, app.client === target.client,
                  app.account?.id == target.client.account.id, screen.viewIfLoaded?.window != nil,
                  let navigation = screen.navigationController, navigation.topViewController === screen,
                  screen.presentedViewController == nil else { return }
            guard result == .opened, let bot = app.routeBots.first(where: { $0.id == profile }) else {
                screen.showNotice(result == .gone ? IntentsText.chatGone() : IntentsText.chatDidNotOpen)
                return
            }
            if let previous = navigation.viewControllers.last(where: {
                guard let chat = ($0 as? ChatViewController)?.session as? LiveChatSession else { return false }
                return target.matches(chat) && !chat.chatGone
            }) {
                navigation.popToViewController(previous, animated: !HQMotion.reduced)
                return
            }
            let summary = app.routeSessions.first { $0.profile == profile && $0.id == ref.id } ??
                SessionSummary(id: ref.id, profile: profile, title: "", preview: nil, lastActive: nil,
                               source: nil, unread: false, isRunning: false)
            let model = bot.canonicalSessionId == ref.id ? app.chat(for: bot) : app.chat(for: summary)
            let next = app.makeChatScreen(model)
            next.hidesBottomBarWhenPushed = true
            next.navigationItem.largeTitleDisplayMode = .never
            ChatViewController.push(next, on: navigation) {}
        }
    }
}
