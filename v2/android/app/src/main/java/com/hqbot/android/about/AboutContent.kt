package com.hqbot.android.about

internal enum class AboutSection(val route: String, val title: String) {
    WhatsNew("whats-new", "What’s new"),
    Privacy("privacy", "Privacy"),
    Licenses("licenses", "Open-source licenses");

    companion object {
        fun fromRoute(route: String): AboutSection? = entries.firstOrNull { it.route == route }
    }
}

internal fun buildDetails(version: String, build: String): String = listOfNotNull(
    version.trim().takeIf { it.isNotEmpty() }?.let { "Version $it" },
    build.trim().takeIf { it.isNotEmpty() }?.let { "Build $it" },
).joinToString(" · ")

internal data class AboutTopic(val title: String, val detail: String)

internal const val DEVELOPMENT_LABEL = "Unpublished development build"
internal const val DEMO_POLICY_MESSAGE =
    "The sample workspace stays offline. You can open the policy outside the demo."

internal enum class Highlight(val title: String, val detail: String) {
    Gateway(
        "Connect to a gateway",
        "Enter your gateway address to open your workspace, or explore the sample workspace offline.",
    ),
    Chats(
        "Chat with your Bots",
        "Talk to one Bot in a chat or bring several Bots together in Groups.",
    ),
    Tasks(
        "Keep track of tasks",
        "Add work to a task list and check it off as you go.",
    ),
    Workspace(
        "Files and Tiles",
        "Browse workspace files and follow your work on the Tiles dashboard.",
    ),
    Calls(
        "Voice calls",
        "Start a voice call from a Bot chat when voice is available.",
    ),
    Pins(
        "Search and pins",
        "Search for tools in More and pin the ones you use often.",
    ),
}

internal val devicePrivacy = listOf(
    AboutTopic(
        "Drafts and approvals",
        "Unsent drafts and approval choices stay on this device. Review each request before allowing a Bot to act.",
    ),
    AboutTopic(
        "Notifications and permissions",
        "Check which previews appear on your lock screen. You can review HQ’s permissions in Android settings.",
    ),
    AboutTopic(
        "Support reports",
        "Review the details you select before copying or saving a report. Other apps may be able to read copies.",
    ),
)

internal val connectedPrivacy = listOf(
    AboutTopic(
        "Messages and attachments",
        "What you send goes to the selected gateway. Its tools and model providers may also process it.",
    ),
    AboutTopic(
        "Voice and calls",
        "Check which service processes your audio before using dictation or starting a voice call.",
    ),
)

/**
 * Exact policy destination from Settings.tsx and AboutView.swift. The license destinations
 * come from the pinned HQ license files and THIRD_PARTY.md. Credits come only from the APK.
 */
internal enum class OfficialPage(val title: String, val url: String, private val license: String? = null) {
    Privacy("HQ privacy policy", "https://gethermeshq.com/privacy"),
    AndroidSdk("Android Software Development Kit License", "https://developer.android.com/studio/terms.html",
        "Android Software Development Kit License"),
    Apache("Apache License 2.0", "https://www.apache.org/licenses/LICENSE-2.0", "Apache-2.0"),
    Mit("MIT License", "https://opensource.org/licenses/MIT", "MIT"),
    Bsd2("BSD 2-Clause License", "https://opensource.org/licenses/BSD-2-Clause", "BSD-2-Clause"),
    Bsd3("BSD 3-Clause License", "https://opensource.org/licenses/BSD-3-Clause", "BSD-3-Clause"),
    Mozilla("Mozilla Public License 2.0", "https://www.mozilla.org/MPL/2.0/", "MPL-2.0");

    fun confirmedUrl(reviewed: OfficialPage?, demo: Boolean): String? =
        url.takeIf { !demo && reviewed == this }

    companion object {
        fun forLicense(license: String, source: String?): OfficialPage? =
            entries.firstOrNull { it.license == license && it.url == source }
    }
}

private val wordBreak = Regex("""\s+""")

/** Match literal words across fields, in any order. Never treat a query as a pattern or a URL. */
internal class AboutQuery(raw: String) {
    val words = raw.trim().split(wordBreak).filter { it.isNotEmpty() }.distinct()
    val active get() = words.isNotEmpty()

    fun matches(vararg fields: String): Boolean =
        words.all { word -> fields.any { it.contains(word, ignoreCase = true) } }

    fun matches(topic: AboutTopic, group: String): Boolean = matches(topic.title, topic.detail, group)
}
