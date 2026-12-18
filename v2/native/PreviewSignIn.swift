#if targetEnvironment(macCatalyst)
import UIKit

/// Only used by the private Mac preview after a gateway has authenticated the user.
@MainActor
enum PreviewSignIn {
    static func message(issue: String?) -> String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "Preview"
        let reason = issue ?? "Read or save"
        return "Workspace \(version) couldn’t save this sign-in to Keychain. \(reason)."
    }

    // The authentication window may still be closing when a fast gateway responds.
    private static func presenter() async -> UIViewController? {
        for _ in 0..<60 {
            guard !Task.isCancelled else { return nil }
            if var top = UIApplication.shared.hqKeyWindow?.rootViewController {
                while let child = top.presentedViewController { top = child }
                if top.viewIfLoaded?.window != nil, !top.isBeingDismissed,
                   !top.isBeingPresented, !(top is UIAlertController) { return top }
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return nil
    }

    static func confirm(issue: String?) async -> Bool {
        guard let presenter = await presenter() else { return false }
        return await withCheckedContinuation { continuation in
            let answer = AlertAnswer(continuation, unanswered: false)
            let alert = UIAlertController(
                title: "Connect for this session?",
                message: message(issue: issue) + "\n\nYour gateway accepted the sign-in. If you continue, you’ll need to sign in again after you quit Workspace.",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.answer(false) })
            let connect = UIAlertAction(title: "Connect Once", style: .default) { _ in answer.answer(true) }
            alert.addAction(connect)
            alert.preferredAction = connect
            presenter.present(alert, animated: true)
        }
    }
}
#endif
