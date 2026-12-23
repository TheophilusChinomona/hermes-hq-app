import SwiftUI
import UIKit

/// What changed in each build, newest first. Written once per build in v2/release-notes and
/// bundled, so it opens offline and always describes the installed build. English only.
struct BuildNotesLink: View {
    @State private var showing = false

    var body: some View {
        if !BuildNotes.all.isEmpty {
            Button { showing = true } label: {
                Label { Text(verbatim: "See every build") } icon: { Image(systemName: "list.bullet.rectangle") }
                    .font(Font.hq(.subheadline, weight: .semibold))
                    .foregroundStyle(Color.hqTintText)
                    .frame(minHeight: dp(44))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("build-notes.open")
            .sheet(isPresented: $showing) { BuildNotes() }
        }
    }
}

struct BuildNotes: View {
    struct Change: Decodable {
        let title, detail: String
    }
    struct Note: Decodable, Identifiable {
        let build, version, summary: String
        let new, improved, fixed: [Change]?
        let test: [String]
        var id: String { build }
        var groups: [(name: String, changes: [Change])] {
            [("New features", new), ("Improved", improved), ("Fixed", fixed)].compactMap { name, changes in
                changes.map { (name: name, changes: $0) }
            }
        }
    }

    static let all: [Note] = {
        guard let url = Bundle.main.url(forResource: "releaseNotes", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Note].self, from: data)) ?? []
    }()

    private static let installed = Bundle.main.infoDictionary?["CFBundleVersion"] as? String

    static func row(in more: MoreViewController?) -> MoreRow {
        MoreRow(id: "build-notes", title: "What Changed", symbol: "list.bullet.rectangle", image: nil, tile: .systemGreen) { [weak more] in
            guard let more, more.presentedViewController == nil else { return nil }
            more.present(UIHostingController(rootView: HQScaledRoot(BuildNotes())), animated: true)
            return nil
        }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var open: Set<String> = Set(all.prefix(1).map(\.build))

    var body: some View {
        let _ = Theme.touch()
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Self.all) { note in
                        entry(note)
                        Divider()
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: dp(500), alignment: .leading)
                .padding(.horizontal, dp(20))
                .frame(maxWidth: .infinity)
            }
            .background(Color.hqPage)
            .navigationTitle(Text(verbatim: "What Changed"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .accessibilityIdentifier("build-notes.close")
                }
            }
        }
    }

    @ViewBuilder private func entry(_ note: Note) -> some View {
        let shown = open.contains(note.build)
        VStack(alignment: .leading, spacing: dp(16)) {
            Button {
                if shown { open.remove(note.build) } else { open.insert(note.build) }
            } label: {
                HStack(alignment: .top, spacing: dp(12)) {
                    VStack(alignment: .leading, spacing: dp(4)) {
                        HStack(spacing: dp(8)) {
                            Text(verbatim: "Build \(note.build)")
                                .font(Font.hq(.headline))
                                .foregroundStyle(Color.hqLabel)
                            if note.build == Self.installed {
                                Text(verbatim: "Installed")
                                    .font(Font.hq(.caption, weight: .semibold))
                                    .foregroundStyle(Color.hqTintText)
                            }
                        }
                        Text(verbatim: note.summary)
                            .font(Font.hq(.subheadline))
                            .foregroundStyle(Color.hqLabel2)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: shown ? "chevron.up" : "chevron.down")
                        .font(Font.hq(.footnote, weight: .semibold))
                        .foregroundStyle(Color.hqLabel2)
                        .padding(.top, dp(4))
                        .accessibilityHidden(true)
                }
                .frame(minHeight: dp(48))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(shown ? "Expanded" : "Collapsed")
            .accessibilityIdentifier("build-notes." + note.build)
            if shown {
                ForEach(note.groups, id: \.name) { group in
                    section(group.name) {
                        ForEach(group.changes, id: \.title) { change in
                            VStack(alignment: .leading, spacing: dp(2)) {
                                Text(change.title)
                                    .font(Font.hq(.body, weight: .medium))
                                    .foregroundStyle(Color.hqLabel)
                                Text(change.detail)
                                    .font(Font.hq(.subheadline))
                                    .foregroundStyle(Color.hqLabel2)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
                section("Try this") {
                    ForEach(note.test, id: \.self) { step in
                        Text(step)
                            .font(Font.hq(.subheadline))
                            .foregroundStyle(Color.hqLabel)
                    }
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, dp(14))
    }

    private func section(_ name: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: dp(10)) {
            Text(name)
                .font(Font.hq(.subheadline, weight: .semibold))
                .foregroundStyle(Color.hqTintText)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}
