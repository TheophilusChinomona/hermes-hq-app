import Testing
import UIKit
@testable import HermesHQNative

@MainActor
struct SheetBackdropTests {
    @Test func pluginReviewCoversTheHeaderAndReleasesItOnDismissal() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let host = UIViewController()
        host.title = "More"
        host.view.backgroundColor = .systemBackground
        let navigation = UINavigationController(rootViewController: host)
        window.rootViewController = navigation
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        window.layoutIfNeeded()

        // UIKit can defer the first presentation until the window has appeared.
        func present(_ page: UIViewController) async {
            await withCheckedContinuation { done in
                navigation.present(page, animated: false) { done.resume() }
            }
            window.layoutIfNeeded()
        }
        func dismiss() async {
            await withCheckedContinuation { done in
                navigation.dismiss(animated: false) { done.resume() }
            }
        }

        let update = AddOnUpdate()
        try #require(update.demo("plugin-asking", bot: "Ivy", model: nil))
        let review = AddOnUpdateController(update: update)
        await present(review)
        let sheet = try #require(review.sheetPresentationController)
        let container = try #require(sheet.containerView)
        let backdrop = try #require(container.subviews.compactMap { $0 as? SheetBackdrop }.first)
        #expect(backdrop.frame == container.bounds)
        let bar = navigation.navigationBar
        #expect(backdrop.convert(backdrop.bounds, to: window).contains(bar.convert(bar.bounds, to: window)))
        #expect(!backdrop.isUserInteractionEnabled)
        #expect(backdrop.accessibilityElementsHidden)
        #expect(!review.view.isDescendant(of: backdrop))
        SheetBackdrop.layout(sheet)
        #expect(container.subviews.filter { $0 is SheetBackdrop }.count == 1)
        backdrop.apply(reduceTransparency: false, highContrast: false)
        // Part of the blur and no tint, or a dark chat behind a sheet turns solid black.
        let held = try #require(backdrop.partial)
        #expect(held.state == .active && !held.isRunning)
        #expect(abs(held.fractionComplete - SheetBackdrop.strength) < 0.01)
        #expect(backdrop.contentView.backgroundColor == nil)
        UIView.performWithoutAnimation { backdrop.apply(reduceTransparency: false, highContrast: true) }
        #expect(abs((backdrop.partial?.fractionComplete ?? 1) - SheetBackdrop.strength) < 0.01)
        #expect((backdrop.contentView.backgroundColor?.cgColor.alpha ?? 0) > 0.2)
        backdrop.apply(reduceTransparency: true, highContrast: true)
        #expect(backdrop.partial == nil && held.state == .inactive)
        #expect(backdrop.effect == nil)
        #expect((backdrop.contentView.backgroundColor?.cgColor.alpha ?? 0) > 0.9)
        backdrop.apply(reduceTransparency: false, highContrast: false)
        await dismiss()
        #expect(backdrop.window == nil)
        #expect(backdrop.partial == nil)

        let preview = UIViewController()
        let interactive = try #require(preview.sheetPresentationController)
        interactive.detents = [.medium(), .large()]
        interactive.largestUndimmedDetentIdentifier = .medium
        await present(preview)
        let previewContainer = try #require(preview.presentationController?.containerView)
        #expect(!previewContainer.subviews.contains { $0 is SheetBackdrop })
        await dismiss()
    }
}
