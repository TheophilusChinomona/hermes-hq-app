import Foundation

/// The share extension only reads names and routing metadata from the current account's roster.
nonisolated struct ShareChat: Codable, Equatable, Sendable {
    let id: String
    let title: String
    var pinned: Bool?
    var lastActive: Double?
}

nonisolated struct ShareDestination: Identifiable, Sendable {
    let bot: ShareBot
    let owner: String
    let title: String
    let pinned: Bool
    let main: Bool

    // Session IDs are only unique within a profile. Profiles exclude ":" even when the session is an OpenClaw key.
    var id: String { bot.profile + ":" + bot.session }
    var label: String { owner + " · " + title }

    static func directory(_ roster: ShareRoster, openClaw: Bool = false) -> [Self] {
        // A previous build may have written a mixed roster. OpenClaw can only
        // send to an agent's own primary chat, confirmed again by the gateway.
        let bots = roster.bots.filter { bot in
            if openClaw {
                return bot.key == ShareRules.key(profile: bot.profile)
                    && ShareRules.openClawSession(bot.session, profile: bot.profile)
            }
            return bot.session.isEmpty || ShareRules.validSession(bot.session)
        }
        let names = Dictionary(grouping: bots, by: { $0.name.lowercased() })
        let pins = Set(roster.pinnedProfiles ?? [])
        var rows: [Self] = []
        for bot in bots {
            let owner = names[bot.name.lowercased()]?.count == 1 ? bot.name : bot.name + " @" + bot.profile
            rows.append(Self(bot: bot, owner: owner, title: "Bot Chat",
                             pinned: bot.canReceive && pins.contains(bot.profile), main: true))
            guard !openClaw, let chats = roster.chats?[bot.profile], ShareRules.validProfile(bot.profile) else { continue }
            let titles = Dictionary(grouping: chats, by: { $0.title.lowercased() })
            let suffixes = Dictionary(grouping: chats, by: { $0.id.suffix(6) })
            var seen: Set<String> = [bot.session]
            for chat in chats where ShareRules.validSession(chat.id) && seen.insert(chat.id).inserted {
                // Two chats with the same title must remain distinguishable, including in the Send button.
                let key = chat.title.lowercased()
                let duplicate = key == "bot chat" || titles[key]?.count != 1
                let suffix = chat.id.suffix(6)
                let identifier = suffixes[suffix]?.count == 1 ? String(suffix) : chat.id
                let title = duplicate ? chat.title + " · " + identifier : chat.title
                let target = ShareBot(key: bot.key, name: bot.name, profile: bot.profile, session: chat.id,
                                      color: bot.color, avatar: bot.avatar, lastActive: chat.lastActive)
                rows.append(Self(bot: target, owner: owner, title: title, pinned: chat.pinned == true, main: false))
            }
        }
        return rows.sorted {
            if $0.bot.canReceive != $1.bot.canReceive { return $0.bot.canReceive }
            if $0.pinned != $1.pinned { return $0.pinned }
            return ($0.bot.lastActive ?? 0) > ($1.bot.lastActive ?? 0)
        }
    }

    static func matching(_ rows: [Self], query: String) -> [Self] {
        let words = query.split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return rows }
        return rows.filter { row in
            let text = row.label + " @" + row.bot.profile
            return words.allSatisfy { text.localizedStandardContains(String($0)) }
        }
    }
}
