// The same welcome and guide live in the signed-out navigation stack on all
// devices. The Add Gateway sheet starts directly at the form, with this guide
// available from Help. No discovery or clipboard access happens on welcome.
import SwiftUI

struct WelcomeView: View {
    let go: (OnboardingStep) -> Void
    let openClaw: () -> Void
    let local: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        GeometryReader { area in
            let split = area.size.width >= dp(650) && area.size.width > area.size.height * 0.95
            if split {
                HStack(spacing: 0) {
                    scene.frame(width: area.size.width * 0.44, height: area.size.height)
                        .clipped()
                    ScrollView {
                        choices(compact: area.size.height < dp(580))
                            .frame(minHeight: area.size.height)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                }
            } else {
                let compact = area.size.height < dp(900) || typeSize.isAccessibilitySize
                let height = min(area.size.width * 0.94, max(area.size.width * 0.54, area.size.height * 0.34))
                ScrollView {
                    VStack(spacing: 0) {
                        scene.frame(height: height).clipped()
                        choices(compact: compact)
                            .frame(minHeight: area.size.height - height)
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .ignoresSafeArea(.container, edges: .top)
        .background(Color.hqPage.ignoresSafeArea())
    }

    // The illustration fills its own region. It never holds controls or text,
    // so the art can crop without cutting off a route at an accessibility size.
    private var scene: some View {
        Color.hqPage.overlay {
            GeometryReader { area in
                let excess = max(0, area.size.width * 1.25 - area.size.height)
                Image("HQDawn").resizable().scaledToFill()
                    .frame(width: area.size.width, height: area.size.height)
                    .offset(y: excess * 0.10)
                    .accessibilityHidden(true)
            }
        }
    }

    private func choices(compact: Bool) -> some View {
        VStack(spacing: compact ? dp(14) : dp(24)) {
            VStack(spacing: dp(8)) {
                Text("Welcome to HQ")
                    .font(Font.hq(.largeTitle, weight: .hqBold))
                    .tracking(-0.9)
                    .foregroundStyle(Color.hqLabel)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("onboarding.welcome")
                Text("Your Bot runs on a computer or in the cloud. HQ brings its chats to this \(DeviceWord.name).")
                    .font(Font.hq(.body))
                    .foregroundStyle(Color.hqLabel2)
                    .lineSpacing(2)
                    .frame(maxWidth: dp(370))
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: dp(10)) {
                if DeviceWord.isMac {
                    GuideChoiceRow(symbol: "laptopcomputer", title: "Use this Mac",
                                   text: "Connect to Hermes running here.", id: "onboarding.welcome.local", compact: compact, action: local)
                }
                GuideChoiceRow(symbol: "link", title: "I have an address",
                               text: "Enter a Hermes link and sign in.", id: "onboarding.welcome.address", compact: compact) { go(.connect) }
                GuideChoiceRow(symbol: "desktopcomputer", title: "Help me connect my Bot",
                               text: "Find the address on my computer.",
                               id: "onboarding.welcome.computer", compact: compact) { go(.hermes) }
                GuideChoiceRow(symbol: "sparkles", title: "I’m starting from scratch",
                               text: "Set up Hermes on a computer or in the cloud.", id: "onboarding.welcome.new", compact: compact) { go(.getHermes) }
            }
            VStack(spacing: 0) {
                Button(action: openClaw) {
                    Label("Connect to OpenClaw", systemImage: "bolt.horizontal.circle")
                        .frame(maxWidth: .infinity, minHeight: dp(44))
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("onboarding.welcome.openclaw")
                .accessibilityHint("Use a QR code, setup code or address.")
                Button { go(.start) } label: {
                    Text("Advanced setup · Cloud, SSH & more")
                        .frame(maxWidth: .infinity, minHeight: dp(44))
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("onboarding.welcome.start")
            }
            .buttonStyle(.plain)
            .font(Font.hq(.subheadline, weight: .medium))
            .multilineTextAlignment(.center)
            .foregroundStyle(Color.hqTintText)
            #if !targetEnvironment(macCatalyst)
            HQ2GuideLink()
            #endif
        }
        .frame(maxWidth: dp(440))
        .padding(.horizontal, dp(20))
        .padding(.vertical, compact ? dp(12) : dp(24))
        .frame(maxWidth: .infinity)
    }
}

/// A close-up of the welcome illustration follows the user through sign-in.
/// Crop in the artwork's own 720 × 900 coordinates, independent of device scale.
struct SetupPortrait: View {
    var size: CGFloat = dp(54)

    var body: some View {
        Image("HQDawn")
            .resizable()
            .frame(width: size * 2, height: size * 2.5)
            .offset(y: size * 95 / 360)
            .frame(width: size, height: size)
            .clipShape(Circle())
            .accessibilityHidden(true)
    }
}

struct SetupGuideHeading: View {
    let title: String
    let id: String
    let progress: (step: Int, total: Int)?

    var body: some View {
        VStack(alignment: .leading, spacing: dp(14)) {
            if let progress {
                // The navigation title already speaks the step number.
                HStack(spacing: dp(6)) {
                    ForEach(1...progress.total, id: \.self) { step in
                        Capsule().fill(step <= progress.step ? Color.hqTintFill : Color(uiColor: HQPalette.fill3))
                    }
                }
                .frame(height: dp(4))
                .accessibilityHidden(true)
            } else {
                SetupPortrait(size: dp(46))
            }
            Text(hqText(title))
                .font(Font.hq(.title, weight: .hqBold))
                .tracking(-0.5)
                .foregroundStyle(Color.hqLabel)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier(id)
        }
    }
}

/// Shared instructions for the first run, Add Gateway and sign-in recovery.
/// The copied text and its preview use the same device and privacy selection.
enum SetupInstructions {
    static let guide = "https://hermesagent.com/docs/user-guide/features/webapp-auth"

    static func message(privateOnly: Bool) -> String {
        let scope = privateOnly
            ? "Keep the address private to my Tailscale network. Help me install Tailscale if needed and sign in with the same account on this computer and my \(DeviceWord.name)."
            : "Explain the public Tailscale address and Nous sign-in before enabling them."
        let command = OnboardingCopy.connectCommand + " -s -- --agent" + (privateOnly ? " --private" : "")
        return """
        Please connect this computer to HQ on my \(DeviceWord.name). \(scope)

        First check that your terminal runs directly on the Mac or Linux computer hosting Hermes. If it runs elsewhere, including in a container, stop and tell me. Review the HQ Connect script, describe what it will change and wait for my confirmation before running it.

        \(command)

        If setup prints NEXT STEP, walk me through it. Send me any sign-in link I need. I’ll enter passwords directly on the computer or sign-in page. Never ask me to paste secrets into chat. Wait for me to confirm each action before continuing.

        Once setup reports DONE, send me the HTTPS address for HQ and remind me to sign in with the same Nous account. If something fails, explain how to fix it without sharing credentials or files.
        """
    }

    static var windowsMessage: String {
        """
        Help me connect HQ on my \(DeviceWord.name) to this Windows computer over our private Tailscale network. Check the installed Hermes version and Webapp status, then explain any changes and wait for me to approve them.

        Use the current Hermes sign-in guide at \(guide). Keep the service on this private network, require sign-in and preserve any existing Tailscale shares. Never enable public Funnel. If a password or other secret is needed, guide me to enter it directly on this computer, never in chat.

        Verify the connection and tell me the HTTPS address and sign-in method to use in HQ. If you cannot run commands on this computer, stop and explain the manual steps.
        """
    }

    static var manual: [String] {
        [
            "On the computer running Hermes, check `hermes webapp --status`. Note the port and any existing sign-in method. If the command is missing, check your Hermes version.",
            "For Tailscale, sign in on both devices with one account. Check `tailscale serve status` before changing existing shares. For another HTTPS proxy, use its hostname instead.",
            "In the Webapp guide, follow the Tailscale Serve or HTTPS proxy example. Replace the sample address with yours. Register that address with Nous before sharing the Webapp.",
            "For password sign-in on a private network, use the guide’s password instructions instead. Changing a password ends earlier sessions. Restart the gateway when prompted.",
            "Open the HTTPS address on this \(DeviceWord.name) and check for a sign-in screen. Enter that address in HQ, including any port. Leave out passwords and temporary login codes."
        ]
    }

    static var manualText: String {
        let steps = manual.enumerated().map { "\($0.offset + 1). \(GuideText.plain($0.element))" }
        return (steps + [guide, OnboardingCopy.Links.tailscaleServe]).joined(separator: "\n\n")
    }
}
