#if DEBUG && targetEnvironment(simulator)
import UIKit

/// Only the fictional linked-chat launch opts in. Save counts and durations, never chat content.
@MainActor final class LinkedBotProfile: NSObject {
    static let enabled: Bool = {
        let args = ProcessInfo.processInfo.arguments
        return ["-HQDemoAllGateways", "-HQDemoLinkedBots", "-HQDemoLinkedStress"].allSatisfy(args.contains)
    }()

    private let start = CACurrentMediaTime()
    private var link: CADisplayLink?
    private var lastTick: CFTimeInterval?
    private var intervals = [Double]()
    private var updates = [Double]()
    private var edits = [Double]()
    private var editTimes = [Double]()
    private var firstUpdate: Double?
    private var lastUpdate: Double?
    private var opened: Double?

    func begin() {
        guard link == nil else { return }
        let display = CADisplayLink(target: self, selector: #selector(sample))
        display.add(to: .main, forMode: .common)
        link = display
    }

    @objc private func sample() {
        let now = CACurrentMediaTime()
        if let lastTick { intervals.append((now - lastTick) * 1000) }
        lastTick = now
    }

    func edited(since time: Double) {
        let now = CACurrentMediaTime()
        edits.append((now - time) * 1_000_000)
        editTimes.append(now)
    }

    func applied(_ change: ChatChange, rows: Int, since time: Double) {
        let now = CACurrentMediaTime()
        if rows >= 1000, opened == nil { opened = (now - start) * 1000 }
        if case .updated = change, rows > 1000 {
            updates.append((now - time) * 1_000_000)
            if firstUpdate == nil { firstUpdate = now }
            lastUpdate = now
        }
    }

    func finish() {
        link?.invalidate()
        link = nil
        guard let opened else { return }
        // Freeze the first full run. A later reopen checks draft recovery.
        let url = URL.cachesDirectory.appendingPathComponent("linked-profile.json")
        guard !FileManager.default.fileExists(atPath: url.path) else { return }
        let overlap = editTimes.filter { $0 > (firstUpdate ?? .infinity) && $0 < (lastUpdate ?? 0) }.count
        let report: [String: Any] = ["initial_rows_ms": opened, "display_callback_ms": intervals,
                                     "apply_updated_us": updates, "edit_us": edits, "edits_between_updates": overlap]
        try? JSONSerialization.data(withJSONObject: report).write(to: url, options: .atomic)
    }
}
#endif
