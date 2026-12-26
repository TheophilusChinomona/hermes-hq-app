import Testing
import UIKit
@testable import HermesHQNative

/// Going back from a chat with its keyboard up, the Bots field used to wait in
/// mid-page where that keyboard had been, then drop to the foot in one frame.
@MainActor @Suite("Page input keyboard", .serialized)
struct PageInputKeyboardTests {
    @Test func onlyFollowsAKeyboardRaisedForItsPage() {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let root = UIViewController(), page = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        root.addChild(page)
        let field = PhonePageInput(id: "tasks.capture", placeholder: "Add a task", action: "Save task")
        field.install(in: page)
        field.isHidden = false
        func show() {
            page.view.frame = root.view.bounds
            root.view.addSubview(page.view)
            page.view.layoutIfNeeded()
        }
        var follows: Bool {
            page.view.constraints.contains {
                $0.isActive && $0.firstItem === field && $0.secondItem === page.view.keyboardLayoutGuide
            }
        }
        func post(top: CGFloat) {
            let bounds = window.screen.bounds
            NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: nil, userInfo: [
                UIResponder.keyboardFrameEndUserInfoKey: CGRect(x: 0, y: top, width: bounds.width, height: 336),
            ])
        }

        show()
        #expect(!follows)
        post(top: window.screen.bounds.maxY)   // the chat's keyboard, on its way out
        #expect(!follows)
        post(top: window.screen.bounds.maxY - 336)   // another pane's keyboard
        #expect(follows)

        // Covered by a chat, then uncovered again: back at rest until it is focused.
        page.view.removeFromSuperview()
        show()
        #expect(!follows)
        field.textViewDidBeginEditing(field.textView)
        #expect(follows)
    }
}
