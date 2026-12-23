import AppKit
import Carbon

// Keep automation source constant. Even the search text travels as a typed
// event parameter, never through a shell, process argument or script source.
@MainActor enum MacMusic {
    private nonisolated static func determinePermission(ask: Bool) -> String {
        let target = NSAppleEventDescriptor(bundleIdentifier: "com.apple.Music")
        switch AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, ask) {
        case noErr: return "allowed"
        case OSStatus(errAEEventWouldRequireUserConsent): return "unknown"
        default: return "denied"
        }
    }

    static func permission(ask: Bool = false) -> String {
        guard !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").isEmpty
        else { return "unavailable" }
        return determinePermission(ask: ask)
    }

    static func requestPermission() async -> String {
        guard !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").isEmpty
        else { return "unavailable" }
        return await Task.detached(priority: .userInitiated) {
            determinePermission(ask: true)
        }.value
    }

    static func perform(_ op: String, _ args: MacFields, _ scopes: Set<String>, _ expires: Date) throws -> MacFields {
        let action = (args["action"] as? String)?.lowercased() ?? ""
        let query = args["query"] as? String ?? ""
        let read = scopes.contains("nowPlaying")
        guard permission() == "allowed",
              (op == "music.now" && read && args.isEmpty) ||
              (op == "music.control" && scopes.contains("control") &&
               ["play", "pause", "next", "previous"].contains(action) &&
               (query.isEmpty || action == "play") && query.utf16.count <= 120)
        else { throw MacFailure.denied }
        let script = """
        on performmusic(verb, searchText, includeSong)
            with timeout of 6 seconds
                tell application id "com.apple.Music"
                    if verb is "play" then
                        if searchText is "" then
                            play
                        else
                            set matchingTracks to search library playlist 1 for searchText
                            if (count of matchingTracks) is 0 then return {"missing"}
                            play item 1 of matchingTracks
                        end if
                    else if verb is "pause" then
                        pause
                    else if verb is "next" then
                        next track
                    else if verb is "previous" then
                        previous track
                    end if
                    if not includeSong then return {"done"}
                    set currentState to player state as text
                    if currentState is "stopped" then return {"stopped"}
                    return {currentState, name of current track, artist of current track, album of current track, duration of current track, player position}
                end tell
            end timeout
        end performmusic
        """
        try MacService.checkActive(expires)
        let reply = try MacService.runHandler(script, "performmusic", [.init(string: action), .init(string: query), .init(boolean: read)])
        guard let state = reply.atIndex(1)?.stringValue, state != "missing" else { throw MacFailure.missing }
        if !read { return ["action": action] }
        var result: MacFields = ["state": state]
        if let title = reply.atIndex(2)?.stringValue {
            var item: MacFields = ["title": title]
            item["artist"] = reply.atIndex(3)?.stringValue
            item["album"] = reply.atIndex(4)?.stringValue
            item["duration_s"] = reply.atIndex(5)?.doubleValue
            item["position_s"] = reply.atIndex(6)?.doubleValue
            result["item"] = item
        }
        return result
    }

}

extension MacService {
    @MainActor static func runHandler(_ source: String, _ name: String, _ arguments: [NSAppleEventDescriptor]) throws -> NSAppleEventDescriptor {
        let event = NSAppleEventDescriptor(eventClass: AEEventClass(kASAppleScriptSuite),
            eventID: AEEventID(kASSubroutineEvent), targetDescriptor: nil,
            returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
        event.setParam(.init(string: name), forKeyword: AEKeyword(keyASSubroutineName))
        let params = NSAppleEventDescriptor.list()
        for value in arguments { params.insert(value, at: 0) }
        event.setParam(params, forKeyword: AEKeyword(keyDirectObject))
        var error: NSDictionary?
        guard let runner = NSAppleScript(source: source) else { throw MacFailure.missing }
        let result = runner.executeAppleEvent(event, error: &error)
        guard error == nil else { throw MacFailure.missing }
        return result
    }
}
