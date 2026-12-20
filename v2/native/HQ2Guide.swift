import SwiftUI
import UIKit

/// The same offline guide is available before sign-in, from What's New and from More.
/// It never needs the account, a chat session or a network connection.
struct HQ2GuideLink: View {
    @State private var showing = false

    var body: some View {
        Button { showing = true } label: {
            Label("HQ 2 guide", systemImage: "book")
                .font(Font.hq(.subheadline, weight: .semibold))
                .foregroundStyle(Color.hqTintText)
                .frame(minHeight: dp(44))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("hq2.open")
        .accessibilityHint("Find your chats and see what changed since HQ 1.")
        .sheet(isPresented: $showing) { HQ2Guide() }
    }
}

struct HQ2Guide: View {
    // Increase Contrast can give a dark sheet a pale blue primary button.
    private nonisolated static let buttonLabel = UIColor { @Sendable traits in
        let set = ThemeTable.set(generation: traits[ThemeGenerationTrait.self])
        let dark = traits.userInterfaceStyle == .dark
        let high = traits.accessibilityContrast == .high || HQAccessibility.overrides.contrast
        let tokens = set.isStandardLook && high
            ? (dark ? ThemedColor.increasedDark : ThemedColor.increasedLight)
            : set.tokens(dark: dark, increaseContrast: high)
        let fill = tokens.tintFill.over(tokens.page.over(.white))
        if tokens.onTintFill.contrast(with: fill) >= 4.5 { return tokens.onTintFill.uiColor }
        return RGBA.black.contrast(with: fill) > RGBA.white.contrast(with: fill) ? .black : .white
    }

    private struct Topic: Decodable, Identifiable {
        struct Step: Decodable {
            let label: String
            let mobile, text: String?
            var body: String? { mobile ?? text }
        }
        let id, title: String
        let steps: [Step]
    }

    private static let topics: [Topic] = {
        guard let url = Bundle.main.url(forResource: "hq2Guide", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode([Topic].self, from: data) else { return [] }
        return decoded.filter { $0.steps.contains { $0.body != nil } }
    }()

    /// A help command has no tab or saved route. Use the calling More controller on iPad too.
    static func row(in more: MoreViewController?) -> MoreRow {
        MoreRow(id: "hq2-guide", title: "HQ 2 guide", symbol: "book", image: nil, tile: .systemIndigo) { [weak more] in
            guard let more, more.presentedViewController == nil else { return nil }
            more.present(UIHostingController(rootView: HQScaledRoot(HQ2Guide())), animated: true)
            return nil
        }
    }

    @Environment(\.dismiss) private var dismiss
    @AppStorage("hq.guide.v2.topic") private var bookmark = ""
    @State private var index: Int?
    @AccessibilityFocusState private var headingFocused: Bool

    var body: some View {
        let _ = Theme.touch()
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: dp(index == nil ? 12 : 18)) {
                    if let index {
                        chapter(Self.topics[index], number: index + 1)
                    } else {
                        contents
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: dp(500), alignment: .leading)
                .padding(dp(20))
                .frame(maxWidth: .infinity)
            }
            .id(index)
            .background(Color.hqPage)
            .navigationTitle("HQ 2 guide")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if index != nil {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { index = nil } label: { Label("Topics", systemImage: "list.bullet") }
                            .accessibilityIdentifier("hq2.topics")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .accessibilityIdentifier("hq2.close")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !Self.topics.isEmpty { footer }
            }
            .onChange(of: index) { _, value in
                if let value { bookmark = Self.topics[value].id }
                headingFocused = true
            }
        }
    }

    private func heading(_ title: String) -> some View {
        Text(title)
            .font(Font.hq(index == nil ? .title2 : .title, weight: .hqBold))
            .foregroundStyle(Color.hqLabel)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
            .accessibilityFocused($headingFocused)
            .accessibilityIdentifier("hq2.heading")
    }

    @ViewBuilder private var contents: some View {
        HStack(spacing: dp(12)) {
            SetupPortrait(size: dp(46))
            heading("Moving from HQ 1 to HQ 2")
        }
        if Self.topics.isEmpty {
            Text("This copy of HQ couldn’t load the guide. Keep your drafts on this device and check More → Settings → About → Support.")
        } else {
            Text("Start with the same gateway and a chat you remember. Pick a topic or follow the guide in order. Reopen it anytime from More.")
                .font(Font.hq(.body))
                .foregroundStyle(Color.hqLabel2)
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 0) {
                ForEach(Array(Self.topics.enumerated()), id: \.element.id) { offset, topic in
                    Divider()
                    Button { index = offset } label: {
                        HStack(spacing: dp(12)) {
                            Text(String(offset + 1))
                                .monospacedDigit()
                                .foregroundStyle(Color.hqTintText)
                                .accessibilityHidden(true)
                            Text(topic.title)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Image(systemName: "chevron.right")
                                .foregroundStyle(Color.hqLabel2)
                                .accessibilityHidden(true)
                        }
                        .font(Font.hq(.body, weight: .medium))
                        .foregroundStyle(Color.hqLabel)
                        .multilineTextAlignment(.leading)
                        .padding(.vertical, dp(10))
                        .frame(minHeight: dp(48))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("hq2.topic." + topic.id)
                }
            }
        }
    }

    @ViewBuilder private func chapter(_ topic: Topic, number: Int) -> some View {
        Text("Topic \(number) of \(Self.topics.count)")
            .font(Font.hq(.subheadline, weight: .semibold))
            .foregroundStyle(Color.hqTintText)
        heading(topic.title)
        ForEach(topic.steps, id: \.label) { step in
            if let body = step.body {
                VStack(alignment: .leading, spacing: dp(5)) {
                    Text(step.label)
                        .font(Font.hq(.headline))
                        .foregroundStyle(Color.hqLabel)
                        .accessibilityAddTraits(.isHeader)
                    Text(body)
                        .font(Font.hq(.body))
                        .foregroundStyle(Color.hqLabel2)
                        .lineSpacing(dp(2))
                        .textSelection(.enabled)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var footer: some View {
        let saved = Self.topics.firstIndex { $0.id == bookmark }
        let last = index == Self.topics.count - 1
        let title = index == nil ? (saved == nil ? "Start guide" : "Resume guide") : (last ? "Finish" : "Next")
        return HStack(spacing: dp(16)) {
            if let index {
                Button("Back") { self.index = index == 0 ? nil : index - 1 }
                    .frame(minHeight: dp(44))
                    .accessibilityIdentifier("hq2.back")
            }
            Button {
                if last {
                    bookmark = ""
                    dismiss()
                } else if let index {
                    self.index = index + 1
                } else {
                    index = saved ?? 0
                }
            } label: {
                Text(title)
                    .foregroundStyle(Color(uiColor: Self.buttonLabel))
                    .frame(maxWidth: .infinity, minHeight: dp(44))
            }
            .tint(Color.hqTintFill)
            .hqGlassProminentButtonStyle()
            .buttonBorderShape(.capsule)
            .accessibilityIdentifier("hq2.next")
        }
        .font(Font.hq(.headline))
        .frame(maxWidth: dp(500))
        .padding(.horizontal, dp(20))
        .padding(.vertical, dp(10))
        .frame(maxWidth: .infinity)
        .background(Color.hqPage)
    }
}
