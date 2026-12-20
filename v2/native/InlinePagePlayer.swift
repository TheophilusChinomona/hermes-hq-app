import UIKit
import WebKit

/// A layout expansion records space for a player, never permission to read or run it.
nonisolated enum InlinePageSource: Equatable, Sendable {
    case file(path: String, name: String, context: MediaContext)
    case code(String)

    static let limit = 2 * 1024 * 1024
    static let bar: CGFloat = 48

    static func source(_ block: MarkdownBlock, in reply: BubbleRow) -> Self? {
        guard !reply.mine, !reply.pending, !reply.streaming, reply.sender == nil else { return nil }
        switch block {
        case .pageCard(let ref):
            guard let path = ref.attachment.gatewayPath, !reply.pagesUpdatedBelow.contains(path),
                  let context = reply.mediaContext else { return nil }
            return .file(path: path, name: ref.attachment.name, context: context)
        case .code("HTML", let code, _, _):
            guard code.utf8.count < limit,
                  code.range(of: #"^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b"#, options: [.regularExpression, .caseInsensitive]) != nil,
                  code.range(of: #"</html>\s*$"#, options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
            return .code(code)
        default: return nil
        }
    }

    var name: String {
        if case .file(_, let name, _) = self { return name }
        return "HTML reply"
    }

    @MainActor func read() async throws -> String {
        switch self {
        case .code(let html): return html
        case .file(let path, let name, let context):
            let url = try await MediaLoader.shared.file(path: path, name: name, context: context,
                                                        progressKey: "inline." + UUID().uuidString,
                                                        fresh: true, keptOnFailure: false)
            try Task.checkCancellation()
            return try await Self.readDocument(url)
        }
    }

    @concurrent private static func readDocument(_ url: URL) async throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: limit), !data.isEmpty, data.count < limit,
              let html = String(data: data, encoding: .utf8) else { throw MediaLoadError.unavailable }
        return html
    }
}

@MainActor final class InlinePagePlayer: UIView {
    private let action = UIButton(type: .system)
    private let expand = UIButton(type: .system)
    private let status = UILabel()
    private var source: InlinePageSource?
    private var row: String?
    private var scope = ""
    private var read: Task<Void, Never>?
    private var web: InlinePageWebView?
    private weak var full: UIViewController?
    var toggleSpace: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        action.accessibilityIdentifier = "chat.page-run"
        action.isAccessibilityElement = true
        action.addTarget(self, action: #selector(activate), for: .touchUpInside)
        expand.accessibilityIdentifier = "chat.page-expand"
        expand.isAccessibilityElement = true
        expand.addTarget(self, action: #selector(expandPage), for: .touchUpInside)
        status.textColor = ChatPalette.label2
        status.font = HQFont.preferred(.footnote)
        status.adjustsFontForContentSizeCategory = true
        status.numberOfLines = 0
        status.textAlignment = .center
        for child in [status, action, expand] { addSubview(child) }
        clipsToBounds = true
        update()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private static func button(_ title: String, symbol: String) -> UIButton.Configuration {
        var config = UIButton.Configuration.plain()
        config.title = title
        config.image = UIImage(systemName: symbol)
        config.imagePadding = 6
        config.contentInsets = .init(top: 0, leading: 4, bottom: 0, trailing: 4)
        config.preferredSymbolConfigurationForImage = .init(textStyle: .subheadline)
        config.titleTextAttributesTransformer = .init { input in
            var attributes = input
            attributes.font = HQFont.scaled(15, weight: .medium, like: .subheadline, cap: 20)
            return attributes
        }
        return config
    }

    func configure(_ source: InlinePageSource, row: String?, scope: String) {
        if self.source != source || self.row != row || self.scope != scope { reset() }
        self.source = source
        self.row = row
        self.scope = scope
        update()
    }

    func reset() {
        clearRun()
        source = nil
        row = nil
        scope = ""
    }

    private func clearRun() {
        read?.cancel()
        read = nil
        full?.dismiss(animated: false)
        full = nil
        web?.invalidate()
        web?.removeFromSuperview()
        web = nil
        status.text = nil
    }

    private var hasSpace: Bool { bounds.height > InlinePageSource.bar }

    private func update() {
        let started = read != nil || web != nil
        let idle = !started && status.text == nil
        action.configuration = started ? Self.button("Stop", symbol: "stop.fill")
            : Self.button(idle ? "Run in chat" : "Try again", symbol: "play.fill")
        action.accessibilityLabel = action.configuration?.title
        action.accessibilityHint = started ? "Closes the interactive page" : "Runs this page offline"
        expand.isHidden = read != nil || (web == nil && !hasSpace)
        expand.configuration = web != nil ? Self.button("Expand", symbol: "arrow.up.left.and.arrow.down.right")
            : Self.button("Close", symbol: "xmark")
        expand.accessibilityLabel = expand.configuration?.title
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let height = max(0, bounds.height - InlinePageSource.bar)
        let content = CGRect(x: 0, y: 0, width: bounds.width, height: height)
        if let web, web.superview === self { web.frame = content }
        status.frame = content.insetBy(dx: 8, dy: 0)
        // A recycled row can still have the expanded layout. Never use that
        // as approval to reopen a file. Keep Run and Close in the centre.
        let barY = web == nil && status.text == nil ? height / 2 : height
        let width = expand.isHidden ? bounds.width : bounds.width / 2
        action.frame = CGRect(x: 0, y: barY, width: width, height: InlinePageSource.bar)
        expand.frame = CGRect(x: width, y: barY, width: bounds.width - width, height: InlinePageSource.bar)
    }

    @objc private func activate() {
        guard let source else { return }
        if web != nil || read != nil { stop(); return }
        status.text = "Loading page…"
        read = Task { [weak self] in
            do {
                let html = try await source.read()
                guard !Task.isCancelled, let self else { return }
                self.read = nil
                let view = InlinePageWebView(html: html) { [weak self] in self?.failed() }
                self.status.text = nil
                self.web = view
                self.addSubview(view)
                self.update()
                UIAccessibility.post(notification: .layoutChanged, argument: view)
            } catch {
                if !Task.isCancelled { self?.failed() }
            }
        }
        update()
        if !hasSpace { toggleSpace?() }
    }

    private func failed() {
        clearRun()
        status.text = "Can’t run this page. Try a self-contained HTML file under 2 MB."
        update()
        UIAccessibility.post(notification: .announcement, argument: status.text)
    }

    private func stop() {
        clearRun()
        if hasSpace { toggleSpace?() }
        update()
    }

    @objc private func expandPage() {
        guard let web else { stop(); return }
        var responder: UIResponder? = self
        while let current = responder, !(current is UIViewController) { responder = current.next }
        guard let presenter = responder as? UIViewController, presenter.presentedViewController == nil else { return }
        let screen = InlinePageScreen()
        screen.title = source?.name
        screen.view.backgroundColor = ChatPalette.page
        screen.onCollapse = { [weak self] in self?.collapse() }
        let sheet = UINavigationController(rootViewController: screen)
        sheet.modalPresentationStyle = .overFullScreen
        full = sheet
        screen.view.addSubview(web)
        web.translatesAutoresizingMaskIntoConstraints = false
        let safe = screen.view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo: safe.topAnchor),
                                     web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
                                     web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
                                     web.bottomAnchor.constraint(equalTo: safe.bottomAnchor)])
        presenter.present(sheet, animated: !HQMotion.reduced)
    }

    private func collapse() {
        full?.dismiss(animated: !HQMotion.reduced) { [weak self] in
            guard let self, let web = self.web else { return }
            self.full = nil
            web.translatesAutoresizingMaskIntoConstraints = true
            self.addSubview(web)
            self.setNeedsLayout()
            UIAccessibility.post(notification: .layoutChanged, argument: self.expand)
        }
    }
}

private final class InlinePageScreen: UIViewController {
    var onCollapse: (() -> Void)?

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Collapse", style: .done, target: self,
                                                             action: #selector(collapse))
        addKeyCommand(UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(collapse)))
    }

    @objc private func collapse() { onCollapse?() }
    override func accessibilityPerformEscape() -> Bool { collapse(); return true }
}
