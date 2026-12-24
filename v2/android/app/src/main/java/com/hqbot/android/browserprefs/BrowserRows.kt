package com.hqbot.android.browserprefs

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

internal enum class BrowserGroup(val title: String, val keywords: String) {
    PROFILE("Browser profile", "choice chrome chromium sign-ins ownership window browser add-on plugin"),
    NETWORK("Local & private URLs", "network address routing localhost privacy security"),
    CLOUD("Browser Use Cloud", "account provider setup scope exceptions skipped billing"),
    DEMO("Demo", "fictional reset version older"),
}

internal data class BrowserRow(
    val title: String,
    val value: String? = null,
    val detail: String? = null,
    val edit: BrowserEdit? = null,
    val warning: Boolean = false,
    val keywords: String = "",
)

internal data class BrowserSection(
    val group: BrowserGroup,
    val rows: List<BrowserRow>,
    val footer: String? = null,
)

private val separators = Regex("[^\\p{L}\\p{N}]+")
private fun String.normalized() = lowercase(Locale.ROOT).replace(separators, " ").trim()

internal fun List<BrowserSection>.matching(query: String): List<BrowserSection> {
    val words = query.normalized().split(' ').filter { it.isNotEmpty() }
    if (words.isEmpty()) return this
    return mapNotNull { section ->
        val common = "${section.group.title} ${section.group.keywords} ${section.footer.orEmpty()}".normalized()
        val rows = section.rows.filter { row ->
            val text = "${row.title} ${row.detail.orEmpty()} ${row.value.orEmpty()} ${row.keywords}".normalized()
            words.all { it in common || it in text }
        }
        if (rows.isEmpty()) null else section.copy(rows = rows)
    }
}

private fun Boolean?.state() = when (this) {
    true -> "On"
    false -> "Off"
    null -> "Not reported"
}

private fun BrowserAddOn.unavailable(): String = when (state) {
    AddOnState.UNAVAILABLE -> "Check the gateway connection and the HQ browser add-on, then refresh."
    AddOnState.INCOMPATIBLE -> "The browser add-on and Hermes are incompatible. Review their versions on the gateway."
    AddOnState.UPDATE, AddOnState.READY -> "Update the HQ browser add-on on the gateway to use this feature."
}

private fun BrowserReport.profileRow(): BrowserRow {
    val unavailable = when {
        wrongBot -> "The gateway reported another Bot. Refresh before reviewing these settings."
        !addOn.canReadChoice -> addOn.unavailable()
        else -> "The add-on didn’t confirm this Bot’s choice. Refresh to check again."
    }
    fun status(title: String, detail: String) = BrowserRow(title, detail = detail, keywords = "current selected")
    val selected = choice
    return when (selected?.kind) {
        BrowserKind.OWN -> status("Its own profile", "HQ manages a separate Chrome profile for this Bot on the gateway.")
        BrowserKind.COPY -> {
            val copied = selected.copiedAt?.let {
                val whenCopied = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
                    .withZone(ZoneId.systemDefault()).format(Instant.ofEpochSecond(it))
                "Last copied $whenCopied."
            }
            status("Copy of a Chrome profile", copied ?: "This Bot uses a separate copy on the gateway.")
        }
        BrowserKind.CLOUD -> status("Browser Use Cloud", "The add-on reports this Bot is set to use Browser Use Cloud.")
        BrowserKind.HOSTED -> status("Hermes Cloud’s browser", "Hermes Cloud provides this browser. Local Chrome profiles and windows are unavailable.")
        BrowserKind.REAL -> status("Real browser profile", "Hermes is set to use a copy of the gateway’s default profile for local browsing.")
        BrowserKind.RELEASED -> status("Management released", "HQ no longer manages this Bot’s browser.")
        BrowserKind.EXTERNAL, BrowserKind.FIXED -> status("Externally managed browser", "A fixed browser connection controls this Bot’s browsing.")
        BrowserKind.REMOTE -> status("Another computer", "This Bot uses a remote browser managed outside HQ.")
        BrowserKind.CAMOFOX -> status("Camofox", "Camofox manages this Bot’s browser.")
        BrowserKind.OFF -> status("Browser add-on off", "The add-on is disabled for this Bot. Profile selection is unavailable.")
        BrowserKind.NO_BROWSER -> status("Browser tools off", "This Bot has no browser. Its tools are disabled in Hermes.")
        BrowserKind.STARTING -> status("Starting browser", "The gateway is starting this Bot’s browser. Refresh in a moment.")
        BrowserKind.UNKNOWN, null -> BrowserRow("Profile choice unavailable", detail = unavailable, warning = true)
    }
}

private fun BrowserConflict.row(): BrowserRow {
    val (title, detail) = when (this) {
        BrowserConflict.HQ_ADDRESS -> "HQ’s managed browser takes priority" to
            "The configured browser address overrides the default profile."
        BrowserConflict.OTHER_ADDRESS -> "A browser address takes priority" to
            "The gateway uses a fixed connection. Review the override with the gateway owner."
        BrowserConflict.CLOUD_PROFILE -> "Cloud provider selected" to
            "The real profile applies only to local browsing."
        BrowserConflict.ENGINE -> "Incompatible browser engine" to
            "Lightpanda can’t use a Chromium profile. Review the engine on the gateway."
        BrowserConflict.NO_PROFILE -> "No default profile" to
            "The gateway reports that its default browser has no profile."
        BrowserConflict.NO_DEFAULT_BROWSER -> "No compatible default browser" to
            "Hermes needs Chrome, Edge, Brave or Chromium as the default on the gateway."
        BrowserConflict.OTHER_BLOCK -> "Real profile unavailable" to
            "The gateway reported a problem with the default profile. Check it in Hermes."
        BrowserConflict.CLOUD_ADDRESS -> "Fixed address and cloud provider" to
            "The configured address takes priority over the cloud provider."
        BrowserConflict.NO_LOCAL_ROUTE -> "Local routing is off" to
            "Private sites may be unavailable when the Bot uses a cloud browser."
        BrowserConflict.BROWSER_EXCEPTION -> "Browser exception" to
            "The browser allows private URLs while other network tools restrict them."
        BrowserConflict.OTHER_TOOLS -> "Separate network permissions" to
            "Other tools can still open private URLs. Changing the browser leaves those tools unchanged."
        BrowserConflict.CLOUD_ACCOUNT -> "Cloud selection needs attention" to
            "Browser Use Cloud is selected without an account configured on this gateway."
    }
    return BrowserRow(title, detail = detail, warning = true, keywords = "conflict override cdp")
}

private val networkWarnings = setOf(
    BrowserConflict.CLOUD_ADDRESS, BrowserConflict.NO_LOCAL_ROUTE,
    BrowserConflict.BROWSER_EXCEPTION, BrowserConflict.OTHER_TOOLS,
)

private fun BrowserReport.routing(): String = when {
    fixedBrowser -> "The configured address determines which browser opens pages. Network access depends on that browser."
    usesCloud && policy?.localRouting == true -> "When allowed, private sites use a separate browser on the gateway. Other sites use the cloud."
    usesCloud -> "Cloud browsing and private network permissions are separate."
    else -> "Local means the gateway computer’s network. Other tools have their own rules in Safety."
}

internal fun BrowserReport.sections(demo: Boolean): List<BrowserSection> {
    val options = if (demo) demoOptions() else emptySet()
    fun active(action: BrowserAction) = action.takeIf { !demo && allows(it) }
    val issues = conflicts()
    val p = policy
    val profile = buildList {
        add(profileRow())
        fun preview(edit: DemoEdit, title: String) {
            if (edit in options) add(BrowserRow(title, edit = edit))
        }
        if (!demo && !writable) add(BrowserRow("Read-only gateway", detail = "Changes are disabled for this connection."))
        active(BrowserAction.OWN)?.let {
            add(BrowserRow(when {
                addOn.hosted || choice?.hosted == true -> "Use the hosted browser"
                choice?.kind == BrowserKind.CLOUD -> "Return to previous browser"
                else -> "Use its own profile"
            },
                detail = if (cloud?.all == true) "Keep this Bot out of the cloud default." else null, edit = it))
        }
        active(BrowserAction.MANAGE)?.let {
            add(BrowserRow("Let HQ manage the browser", detail = "Review replacing the current browser configuration.", edit = it))
        }
        preview(DemoEdit.OWN, "Use its own profile")
        preview(DemoEdit.COPY, "Use a demo profile copy")
        preview(DemoEdit.REFRESH_COPY, "Refresh demo copy")
        preview(DemoEdit.TRANSFER, "Let HQ manage the browser")
        if (choice?.localChrome == true) {
            add(BrowserRow("Show as normal Chrome", choice.normalWindow.state(),
                edit = active(BrowserAction.WINDOW) ?: DemoEdit.WINDOW.takeIf { it in options }, keywords = "visible hidden window"))
        }
        if (p != null) {
            val configured = when (p.provider) {
                Provider.BROWSER_USE -> if (choice?.kind != BrowserKind.CLOUD) "Browser Use Cloud" else null
                Provider.OTHER_CLOUD -> "Another cloud provider"
                Provider.CAMOFOX -> if (choice?.kind != BrowserKind.CAMOFOX) "Camofox" else null
                else -> null
            }
            if (configured != null) add(BrowserRow("Configured provider", configured, keywords = "browser.cloud_provider"))
            if (p.hasAddress == true && choice == null) {
                add(BrowserRow("Browser address", "Configured", keywords = "browser.cdp_url override"))
            }
            val stop = Restriction.STOP_REAL_PROFILE.takeIf { permits(it) }
            add(BrowserRow("Use my real browser profile", p.realProfile.state(),
                when {
                    stop != null -> "Review turning off access to the gateway’s default profile."
                    p.realProfile == true -> "Hermes can use a copy of the gateway’s default profile for local pages."
                    else -> null
                }, edit = stop, keywords = "browser.use_real_profile snapshot"))
            when {
                p.readOnly -> add(BrowserRow("Read-only settings", detail = "Shared preferences are locked on this gateway."))
                p.supported.isEmpty() -> add(BrowserRow("Read-only settings", detail = "The gateway didn’t confirm support for browser edits."))
            }
        } else if (!wrongBot) {
            add(BrowserRow("Browser preferences unavailable", detail = "Refresh to check this Bot’s Hermes settings.", warning = true))
        }
        issues.filter { it !in networkWarnings && it != BrowserConflict.CLOUD_ACCOUNT }.forEach { add(it.row()) }
        preview(DemoEdit.RESOLVE_OVERRIDE, "Preview using the default browser")
    }
    val network = buildList {
        if (p == null) {
            add(BrowserRow("Network settings unavailable", detail = "Refresh to check the selected Bot’s settings."))
        } else {
            val restrict = Restriction.RESTRICT_PRIVATE_URLS.takeIf { permits(it) }
            add(BrowserRow("Browser opens private addresses", p.privateUrls.state(),
                if (restrict != null) "Review restricting this Bot’s access to private URLs." else null,
                edit = restrict, keywords = "browser.allow_private_urls restrict"))
            add(BrowserRow("Use the local browser for private addresses", p.localRouting.state(),
                keywords = "browser.auto_local_for_private_urls"))
            if (p.otherToolsPrivateUrls != null) {
                add(BrowserRow("Other tools allow private URLs", p.otherToolsPrivateUrls.state(),
                    keywords = "security.allow_private_urls"))
            }
            issues.filter { it in networkWarnings }.forEach { add(it.row()) }
        }
    }
    val account = buildList {
        val report = cloud
        if (report == null) {
            add(BrowserRow("Account status unavailable", detail = if (addOn.canReadCloud) {
                "The add-on didn’t confirm the account status. Refresh to try again."
            } else addOn.unavailable(), warning = addOn.canReadCloud))
        } else {
            add(BrowserRow("Gateway account", if (report.configured) "Configured" else "Setup needed",
                detail = if (!report.configured) "Connect a Browser Use account before choosing cloud browsing." else null))
            active(BrowserAction.SET_UP)?.let {
                add(BrowserRow("Connect Browser Use Cloud", detail = "Use an API key for this gateway.", edit = it))
            }
            val selected = when (choice?.kind) {
                BrowserKind.CLOUD -> "Selected"
                BrowserKind.OFF, BrowserKind.NO_BROWSER -> "Unavailable"
                BrowserKind.UNKNOWN, BrowserKind.STARTING, null -> "Not reported"
                else -> if (report.all == true) "Separate choice" else "Not selected"
            }
            add(BrowserRow("For this Bot", selected, edit = active(BrowserAction.CLOUD) ?: DemoEdit.CLOUD.takeIf { it in options },
                detail = when {
                    DemoEdit.CLOUD in options -> "Preview choosing Browser Use Cloud."
                    active(BrowserAction.CLOUD) != null -> "Choose Browser Use Cloud for @$bot."
                    active(BrowserAction.OWN) != null && choice?.kind == BrowserKind.CLOUD -> "Use the Browser profile section to return to the previous browser."
                    else -> null
                }))
            if (BrowserConflict.CLOUD_ACCOUNT in issues) add(BrowserConflict.CLOUD_ACCOUNT.row())
            if (addOn.allBots) {
                add(BrowserRow("Use for all Bots", report.all.state(),
                    detail = "The gateway default also applies to new Bots. Individual Bots can keep a separate choice.",
                    edit = active(BrowserAction.ALL_ON) ?: active(BrowserAction.ALL_OFF)
                        ?: options.firstOrNull { it == DemoEdit.ALL_ON || it == DemoEdit.ALL_OFF }))
            } else {
                add(BrowserRow("Use for all Bots unavailable", detail = "Update the browser add-on for gateway-wide settings."))
            }
            active(BrowserAction.FORGET)?.let {
                add(BrowserRow("Remove cloud key", detail = "Disconnect Browser Use Cloud on this gateway.", edit = it))
            }
            val skipped = report.skipped
            if (skipped != null && (report.all == true || skipped.isNotEmpty() || report.otherSkipped > 0)) {
                val labels = skipped.map { if (demo) it else "@$it" }.toMutableList()
                if (report.otherSkipped > 0) labels.add("${report.otherSkipped} more")
                add(BrowserRow("Skipped Bots", detail = labels.joinToString(", ").ifEmpty { "None reported" }))
            }
        }
    }
    return buildList {
        add(BrowserSection(BrowserGroup.PROFILE, profile, when {
            demo || choice == null -> null
            choice.kind == BrowserKind.COPY -> "Manage the original profile and refresh its sign-ins on the gateway."
            choice.localChrome -> "Window visibility applies on the gateway computer."
            choice.kind == BrowserKind.CLOUD || choice.hosted -> "Cloud usage and account choices are under Browser Use Cloud."
            else -> null
        }))
        add(BrowserSection(BrowserGroup.NETWORK, network, when {
            p == null -> null
            demo -> routing()
            else -> routing() + " Review routing on the gateway under Browser → Local & Private URLs."
        }))
        add(BrowserSection(BrowserGroup.CLOUD, account, when {
            demo -> "No accounts are connected in this demo."
            cloud == null -> null
            else -> "Browser Use Cloud shares one account across this gateway. Cloud browsing can incur charges."
        }))
        if (demo) {
            val version = if (DemoEdit.OLDER_ADD_ON in options) {
                BrowserRow("Preview an older add-on", edit = DemoEdit.OLDER_ADD_ON)
            } else BrowserRow("Restore current add-on", edit = DemoEdit.CURRENT_ADD_ON)
            add(BrowserSection(BrowserGroup.DEMO, listOf(version, BrowserRow("Reset demo", edit = DemoEdit.RESET)),
                "These fictional settings reset when you leave."))
        }
    }
}
