import SwiftUI

/// The gateway owns the available actions and tabs. Both header sizes use the
/// same BotInfoModel so folding the header cannot change which bot is edited.
struct PhoneBotHeader: View {
    @Bindable var model: BotInfoModel
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let bot = model.bot
        let actions = BotInfoTiles.actions(model)
        VStack(alignment: .leading, spacing: dp(20)) {
            HStack(spacing: dp(20)) {
                BotInfoFace(model: model, size: 72)
                VStack(alignment: .leading, spacing: dp(4)) {
                    Text(bot.name)
                        .font(Font.hq(.title, weight: .semibold))
                        .accessibilityIdentifier("bot-info.name")
                        .accessibilityAddTraits(.isHeader)
                    if let role = BotInfoWords.headerRole(name: bot.name, role: bot.role, about: model.description) {
                        Text(role).font(Font.hq(.subheadline)).foregroundStyle(Color.hqLabel2)
                            .accessibilityIdentifier("bot-info.role")
                    }
                    BotInfoStatusLine(model: model)
                }
            }
            .padding(.horizontal, dp(6))
            if size.isAccessibilitySize {
                QuickActionTiles(actions: actions)
            } else {
                HStack(spacing: 0) {
                    ForEach(actions) { action in
                        Button(action: action.run) {
                            VStack(spacing: dp(6)) {
                                Image(systemName: action.symbol)
                                    .font(Font.hq(.body, weight: .medium)).frame(height: dp(22))
                                Text(action.label).font(Font.hq(.caption, weight: .medium))
                            }
                            .frame(maxWidth: .infinity, minHeight: dp(64))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(action.disabled)
                        .accessibilityIdentifier(action.identifier ?? "quick-action." + action.id)
                        .accessibilityValue(action.value ?? "")
                    }
                }
                .background(Color.hqLabel.opacity(0.04), in: RoundedRectangle(cornerRadius: dp(18)))
            }
        }
        .foregroundStyle(Color.hqLabel)
        .padding(.top, dp(12))
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
    }
}

struct PhoneBotTabs: View {
    @Bindable var model: BotInfoModel
    @Namespace private var indicator

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: dp(6)) {
                ForEach(model.tabs) { tab in
                    let active = tab == model.tab
                    Button {
                        if !active {
                            Haptics.play(.selection)
                            HQMotion.withAnimation(HQMotion.Spring.snappy.animation()) { model.select(tab) }
                        }
                    } label: {
                        Text(tab.title)
                            .font(Font.hq(.subheadline, weight: active ? .semibold : .regular))
                            .foregroundStyle(active ? Color.hqLabel : Color.hqLabel2)
                            .fixedSize()
                            .frame(minWidth: dp(44), minHeight: dp(45))
                            .overlay(alignment: .bottom) {
                                if active {
                                    Capsule()
                                        .fill(Color.hqLabel)
                                        .frame(height: dp(2))
                                        .matchedGeometryEffect(id: "tab-underline", in: indicator)
                                }
                            }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(active ? .isSelected : [])
                    if tab != model.tabs.last { Spacer(minLength: 0) }
                }
            }
            // At large text sizes expose every choice without clipping the last tab.
            HStack {
                Picker("Section", selection: Binding(get: { model.tab }, set: { model.select($0) })) {
                    ForEach(model.tabs) { Text($0.title).tag($0) }
                }
                .pickerStyle(.menu)
                Spacer()
            }
        }
        .overlay(alignment: .bottom) { Divider() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bot-info.tab")
    }
}

/// Retain HQ's custom themes and keep the default phone presentation on the
/// same canvas as the other pages in this sheet.
struct PhoneBotCanvas: ViewModifier {
    var enabled: Bool

    func body(content: Content) -> some View {
        if enabled && !Theme.isDesktop {
            content.scrollContentBackground(.hidden)
                .background(Color.hqPage.ignoresSafeArea())
                .listSectionSpacing(.custom(dp(14)))
        } else {
            content
        }
    }
}

struct PhoneBotModelLabel: View {
    @Bindable var model: BotInfoModel
    var title: String

    var body: some View {
        let provider = model.modelInfo.provider
        HStack(spacing: dp(12)) {
            Group {
                if let provider, !provider.isEmpty {
                    ProviderLogoView(provider: provider, modelId: model.modelInfo.model ?? "", size: dp(23))
                } else {
                    Image(systemName: "cpu").font(Font.hq(.title3))
                }
            }
            .frame(width: dp(40), height: dp(40))
            .background(Color.hqPage, in: Circle())
            VStack(alignment: .leading, spacing: dp(4)) {
                Text(title).font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                Text(model.modelChange.value(model.bot)).font(Font.hq(.headline))
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            SettingsChevron()
        }
        .foregroundStyle(Color.hqLabel)
        .padding(.vertical, dp(6))
        .contentShape(Rectangle())
    }
}

/// Reuse the very same profile-scoped config store as Context Window.
/// Opening a bot's Brain must never silently edit the gateway's main profile.
struct PhoneBotBrain: View {
    @Bindable var model: BotInfoModel

    var body: some View {
        Section {
            Button { model.openDefaultModel() } label: { PhoneBotModelLabel(model: model, title: "Default Model") }
                .accessibilityIdentifier("bot-info.default-model")
                .disabled(!model.online || !model.modelChange.available || model.modelChange.switching != nil)
            if let provider = model.modelInfo.provider {
                LabeledContent("Provider", value: EnvKeys.providerDisplayName(forSlug: provider))
            }
            if model.modelPagesAvailable, let store = model.contextStore, store.config != nil {
                let key = "agent.reasoning_effort"
                let effort = ConfigCopy.reasoningEffort(store.value(key))
                row("Reasoning Effort", "brain", "reasoning", ConfigRenderer.optionLabel(key: key, effort)) {
                    guard let navigation = model.host?.navigationController else { return }
                    ConfigScreens.openField(key, store: store, router: SettingsRouter(services: model.services, navigation: navigation))
                }
            }
        } footer: { HQSectionFooter {
            Text(SettingsWords.botModelScope(bot: model.bot.name, isDefault: !model.isOpenClaw && model.isDefault))
                .accessibilityIdentifier("bot-info.model-scope")
        } }
        if model.modelPagesAvailable {
            Section {
                row("Context Window", "rectangle.expand.vertical", "context-window", model.contextWindow) { model.openContextWindow() }
                row("Fallback Models", "arrow.triangle.swap", "fallbacks") { model.openFallbacks() }
                row("Auxiliary Models", "square.stack.3d.up", "auxiliary") { model.openAuxiliary() }
                row("Subagents", "person.2", "subagents", model.subagentsSummary) { model.openSubagents() }
            }
        }
        Section {
            if model.soulAvailable { row("Instructions", "text.alignleft", "soul") { model.openSoul() } }
            row("Skills", "square.grid.2x2", "skills") { model.openSkills() }
            if model.isOpenClaw {
                row("Agent Files & Workspace", "folder", "agent-files") { model.openAgentFiles() }
                row("Dreaming", "moon.stars", "dreaming") { model.openDreaming() }
                row("Memory & Wiki", "book", "memory-wiki") { model.openMemoryWiki() }
            }
        } footer: { HQSectionFooter {
            if model.soulAvailable { Text(BotInfoWords.instructionsFooter(botName: model.bot.name)) }
        } }
    }

    private func row(_ title: String, _ icon: String, _ id: String, _ value: String? = nil, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: dp(12)) {
                Image(systemName: icon).frame(width: dp(22)).accessibilityHidden(true)
                Text(title)
                Spacer(minLength: 0)
                if let value { Text(value).foregroundStyle(Color.hqLabel2).multilineTextAlignment(.trailing) }
                SettingsChevron()
            }
            .foregroundStyle(Color.hqLabel)
            .frame(minHeight: dp(30))
            .contentShape(Rectangle())
        }
        .disabled(!model.online)
        .accessibilityIdentifier("bot-info." + id)
    }
}
