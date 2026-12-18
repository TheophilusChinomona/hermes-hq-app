import Foundation
import Testing
import UIKit
@testable import HermesHQNative

@MainActor @Suite(.serialized) struct HQV2AuditTests {
    @Test func phoneModelHeadersAcrossStates() throws {
        for label in ["long", "bare", "onestop", "offline", "yolo", "tag", "context-warm", "context-full"] {
            let state = try #require(ModelPanelModel.debugCase(label))
            for width in [CGFloat(320), 375, 402, 440] {
                let (panel, height) = ModelPanelView.debugSheet(state, width: width)
                let box = CGRect(x: -0.51, y: -0.51, width: width + 1.02, height: height + 1.02)
                let close = panel.debugSheetPieces.close
                let name = try #require(panel.debugPieces.first(where: { $0.name == "name" })?.view.frame)
                let face = try #require(panel.debugPieces.first(where: { $0.name == "face" })?.view.frame)
                #expect(close.width >= 44 && close.height >= 44)
                #expect(!close.intersects(name) && !face.intersects(name) && !face.intersects(close))
                #expect(box.contains(close) && box.contains(face) && box.contains(name))
            }
        }
    }
    @Test func pinsMigratedExplicitly() throws {
        let suite = "audit.\(UUID().uuidString)"
        let prefs = try #require(UserDefaults(suiteName: suite))
        defer { prefs.removePersistentDomain(forName: suite) }
        let four: [TabChoice] = [.main(.bots), .main(.sessions), .main(.jobs), .main(.workspace)]
        _ = TabOrder.set(four, in: prefs)
        #expect(TabOrder.tabs(in: prefs) == four)
        #expect(TabOrder.normalized(four) == four)
    }
    private func setup() -> (UITabBarController, PhoneDock, UITabBarItem) {
        let host = UITabBarController()
        let controllers = (0..<5).map { index in
            let vc = UIViewController()
            vc.tabBarItem = UITabBarItem(title: "Audit \(index)", image: UIImage(systemName: "person"), tag: index + 1)
            vc.tabBarItem.accessibilityIdentifier = "audit\(index)"
            return vc
        }
        host.viewControllers = controllers
        let dock = PhoneDock(host: host)
        dock.frame = CGRect(x: 0, y: 0, width: 320, height: PhoneDock.rowHeight)
        dock.rebuild()
        dock.layoutIfNeeded()
        return (host, dock, controllers[4].tabBarItem)
    }
    @Test func dockSizesCountsAndBadges() throws {
        let (host, dock, item) = setup()
        defer { withExtendedLifetime(host) {} }
        let buttons = dock.subviews.compactMap { $0 as? UIButton }
        #expect(buttons.count == 5)
        for rtl in [false, true] {
            dock.semanticContentAttribute = rtl ? .forceRightToLeft : .forceLeftToRight
            for width in [CGFloat(320), 375, 402, 440] {
                dock.frame.size.width = width
                dock.setNeedsLayout()
                dock.layoutIfNeeded()
                for b in buttons {
                    #expect(b.frame.width >= 44 && b.frame.height >= 44 && dock.bounds.contains(b.frame))
                    #expect(!buttons.contains(where: { other in other !== b && b.frame.insetBy(dx: 0.1, dy: 0.1).intersects(other.frame) }))
                }
            }
        }
        let last = try #require(buttons.first { $0.accessibilityIdentifier == "audit4" })
        item.badgeValue = "99+"
        last.setNeedsLayout()
        last.layoutIfNeeded()
        #expect(last.accessibilityValue == "99+")
        #expect(last.subviews.contains { $0.bounds.size == CGSize(width: 8, height: 8) && !$0.isHidden })
        #expect(!last.subviews.contains { ($0 as? UILabel)?.text == "99+" })
    }
    @Test func dockFollowsIssueSummaryWithoutCountChange() throws {
        let (host, dock, item) = setup()
        defer { withExtendedLifetime(host) {} }
        let button = try #require(dock.subviews.first { $0.accessibilityIdentifier == "audit4" })
        item.badgeValue = "1"
        item.accessibilityValue = "Fictional connector needs attention"
        dock.refresh()
        #expect(button.accessibilityValue == item.accessibilityValue)
        item.badgeValue = "1"
        item.accessibilityValue = "Fictional add-on needs attention"
        dock.refresh()
        #expect(button.accessibilityValue == item.accessibilityValue)
        item.badgeValue = nil
        item.accessibilityValue = nil
        dock.refresh()
        #expect(button.accessibilityValue == nil)
    }

    @Test func lostSendPreservesTextAndScope() throws {
        let base = BotsTest.tempDirectory()
        let store = LostSends(base: base)
        let text = "  " + String(repeating: "💬A\n", count: 5_000) + "\t"
        for (id, body) in [("blank", "  \n"), ("long", text)] {
            let record = LostSends.Entry(id: id, text: body, at: Date())
            store.note(accountId: "demo", profile: "a", chatId: "c", entry: record)
        }
        store.flush()
        let back = LostSends(base: base)
        #expect(back.entries(accountId: "demo", profile: "a", chatId: "c").count == 1)
        #expect(back.first(accountId: "demo", profile: "a", chatId: "c")?.text == text)
        #expect(back.first(accountId: "demo", profile: "b", chatId: "c") == nil)
        #expect(back.first(accountId: "demo", profile: "a", chatId: "other") == nil)
        #expect(back.first(accountId: "other", profile: "a", chatId: "c") == nil)
        back.purge(accountId: "demo")
        back.flush()
    }
}
