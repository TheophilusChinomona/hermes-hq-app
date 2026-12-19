import SwiftUI
import UIKit

/// A single view switch for the Hermes Sessions list. The two sides share the
/// existing account's filters and navigation stack, including project details.
struct PhoneSessionSwitch: View {
    var model: SessionsHeaderModel

    var body: some View {
        let soft = EditorialCard.usesSoftBacking
        HQSegmentedPicker("Sessions view", options: SessionPills.allCases.map { (SessionsPillsSwitch.word($0), $0) },
                          selection: Binding(get: { model.pills }, set: { next in
                              if next != model.pills { model.onSwitch(next) }
                          }), ticks: false) // pickPills plays the selection haptic.
        .accessibilityIdentifier("sessions.views")
        .environment(\.hqOnSoftCard, soft)
        .background {
            if soft { SoftCardBackground(capsule: true) }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
    }
}

/// Keep the query in the same place while the list regroups or the keyboard moves.
final class PhoneSessionTools: BotChatInput {
    let filters = UIButton(type: .system)

    init(menu: @escaping () -> [UIMenuElement]) {
        super.init(page: .sessions, placeholder: "Search conversations")
        filters.accessibilityIdentifier = "sessions.filter"
        filters.showsMenuAsPrimaryAction = true
        filters.menu = UIMenu(identifier: PageBarCapsule.filterMenuIdentifier, children: [
            UIDeferredMenuElement.uncached { completion in completion(menu()) }
        ])
        let disc = ComposerGlassDisc()
        filters.insertSubview(disc, at: 0)
        disc.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            disc.centerXAnchor.constraint(equalTo: filters.centerXAnchor),
            disc.centerYAnchor.constraint(equalTo: filters.centerYAnchor),
            disc.widthAnchor.constraint(equalTo: filters.widthAnchor, constant: -8),
            disc.heightAnchor.constraint(equalTo: disc.widthAnchor)
        ])
        filters.setImage(UIImage(systemName: "slider.horizontal.3"), for: .normal)
        updateLeading()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func updateLeading() {
        super.updateLeading()
        guard !showsLauncher else { return }
        let cancel = showsCancel || DictationController.shared.isActive(for: self)
        if leadingAccessories.first !== filters || cancel != (leadingAccessories.count == 2) {
            leadingAccessories = cancel ? [filters, accessory] : [filters]
        }
    }

    func update(active: Bool, label: String, value: String?, placeholder: String?) {
        filters.tintColor = active ? tintColor : HQPalette.label
        filters.accessibilityLabel = label
        filters.accessibilityValue = value
        updateSearchPlaceholder(placeholder ?? "Search conversations")
    }
}

/// The same leading column and type hierarchy for Chats and Projects on both devices.
enum SessionListMetrics {
    static var face: CGFloat { Density.ios(32, 26) }
    static var height: CGFloat { Density.ios(60, 48) }
    static var title: Font.TextStyle { Density.compact ? .footnote : .subheadline }
    static var detail: Font.TextStyle { Density.compact ? .caption : .footnote }
}

/// Keep the original head renderer, activity, metadata and pending-message semantics.
struct PhoneSessionRow: View {
    let session: SessionSummary
    let owner: String
    let head: JSONValue?
    let title: String
    let time: String
    let detail: Set<SessionRowDetail>
    let pinned: Bool
    let faces: Bool

    private var state: (String, Color)? {
        if let pending = session.pending {
            return pending.failed ? ("Not delivered", .hqRed) : ("Draft", .hqTintText)
        }
        if session.status == .needsInput { return ("Waiting", .hqOrange) }
        if session.isRunning || session.status == .working { return ("Working", Color(uiColor: ChatPalette.statusWorking)) }
        if session.archived { return ("Archived", .hqLabel2) }
        return nil
    }

    private var preview: String {
        if let snippet = session.searchSnippet { return SessionSearch.plain(snippet) }
        if let pending = session.pending { return pending.text }
        if session.status == .needsInput, let question = session.inputDetail { return question }
        if session.isRunning, let step = session.step { return LiveSteps.line(step) }
        guard detail.contains(.preview) else { return "" }
        let words = RosterPreview.cleanPreviewText(session.preview)
        return words == title ? "" : words
    }

    private var portrait: some View {
        HeadImage(raw: head, profile: session.profile, size: Theme.isDesktop ? DesktopRows.face : SessionListMetrics.face,
                  working: session.isRunning, moods: session.isRunning)
    }

    private var chatTitle: some View {
        HStack(spacing: 4) {
            if let origin = session.origin { PlatformMark(source: origin) }
            Text(title).lineLimit(1)
            if let color = session.color {
                Circle().fill(Color(uiColor: SessionsOrganizer.uiColor(color))).frame(width: 8, height: 8)
            }
            if !pinned && session.pinned { Image(systemName: "pin.fill").font(.hq(.caption2)) }
            if BotMuteCenter.shared.isMuted(session.profile) {
                Image(systemName: "bell.slash").font(.hq(.caption2)).foregroundStyle(Color.hqLabel2)
            }
        }
    }

    var body: some View {
        let compact = Theme.shared.state.appliedDensity == .compact
        let height = Theme.isDesktop ? DesktopRows.height : SessionListMetrics.height
        HStack(spacing: compact ? 8 : 10) {
            if faces { portrait }
            VStack(alignment: .leading, spacing: compact ? 2 : 3) {
                HStack(spacing: 4) {
                    chatTitle.font(.hq(Theme.isDesktop ? DesktopRows.titleStyle : SessionListMetrics.title, weight: .medium)).foregroundStyle(Color.hqLabel)
                    Spacer(minLength: 0)
                    if let value = SessionRowWords.trailing(session, detail: detail, time: time) {
                        Text(value).font(.hq(.caption)).foregroundStyle(Color.hqLabel2).lineLimit(1).fixedSize()
                    }
                }
                let line = preview
                if state != nil || !line.isEmpty || !faces {
                    HStack(spacing: 4) {
                        if !faces {
                            Text(owner)
                            if state != nil || !line.isEmpty { Text("·") }
                        }
                        if let state {
                            Text(state.0).fontWeight(.medium).foregroundStyle(state.1)
                            if !line.isEmpty { Text("·") }
                        }
                        if !line.isEmpty { Text(line) }
                    }.font(.hq(Theme.isDesktop ? DesktopRows.previewStyle : SessionListMetrics.detail)).foregroundStyle(Color.hqLabel2).lineLimit(1)
                }
            }
        }
        .overlay(alignment: .leading) {
            if session.unread { Circle().fill(Color.hqTint).frame(width: 8, height: 8).offset(x: -13) }
        }
        .frame(maxWidth: .infinity, minHeight: max(44, height), alignment: .leading)
        .padding(.horizontal, 20)
    }
}

struct PhoneProjectHeader: View {
    let title: String
    let summary: SessionProjectSummary
    let favorite: Bool

    private var subtitle: (String, Color) {
        if summary.needs > 0 { return ("Waiting for you", .hqOrange) }
        if summary.busy > 0 { return ("\(summary.busy) running", .hqLabel2) }
        if summary.unread > 0 { return ("\(summary.unread) unread", .hqTintText) }
        if let suffix = summary.pathSuffix { return (suffix, .hqLabel2) }
        if summary.verifiedEmpty { return ("No chats yet", .hqLabel2) }
        return (summary.time.isEmpty ? (summary.latestTitle ?? "") : "Updated " + summary.time, .hqLabel2)
    }

    private var folderInk: Color? {
        // Custom project marks own their color. Keep default folders distinct
        // and stable across sorting, filtering and launches.
        guard summary.look.color == nil, summary.look.symbol == nil else { return nil }
        let palette: [Color] = [.blue, .indigo, .orange, .teal, .purple]
        let index = summary.key.utf8.reduce(0) { ($0 * 31 + Int($1)) % palette.count }
        return palette[index]
    }

    var body: some View {
        let compact = Theme.shared.state.appliedDensity == .compact
        let height = Theme.isDesktop ? DesktopRows.height : SessionListMetrics.height
        let mark: CGFloat = compact ? 22 : 26
        HStack(spacing: compact ? 8 : 10) {
            ProjectLookMark(look: summary.look, size: mark, ink: folderInk).frame(width: Theme.isDesktop ? DesktopRows.face : SessionListMetrics.face)
            VStack(alignment: .leading, spacing: compact ? 2 : 3) {
                HStack(spacing: 4) {
                    Text(title).font(.hq(Theme.isDesktop ? DesktopRows.titleStyle : SessionListMetrics.title, weight: .medium)).foregroundStyle(Color.hqLabel)
                    if favorite { Image(systemName: "star.fill").foregroundStyle(Color.hqOrange).font(.hq(.caption)) }
                }
                if !subtitle.0.isEmpty { Text(subtitle.0).font(.hq(Theme.isDesktop ? DesktopRows.previewStyle : SessionListMetrics.detail)).foregroundStyle(subtitle.1) }
            }.lineLimit(1)
            Spacer(minLength: 0)
            Text(String(summary.total)).font(.hq(.footnote)).foregroundStyle(Color.hqLabel2)
            Image(systemName: "chevron.forward").font(.hq(.caption)).foregroundStyle(Color.hqLabel2)
        }
        .frame(minHeight: max(44, height)).padding(.horizontal, 20).contentShape(Rectangle())
    }
}
