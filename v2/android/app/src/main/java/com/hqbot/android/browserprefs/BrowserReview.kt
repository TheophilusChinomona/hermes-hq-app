package com.hqbot.android.browserprefs

internal data class BrowserReview(val title: String, val body: String, val confirm: String)

internal fun BrowserReport.review(edit: BrowserEdit, demo: Boolean): BrowserReview? {
    val name = if (demo) bot else "@$bot"
    if (edit is Restriction && !permits(edit)) return null
    if (edit is DemoEdit && (!demo || edit !in demoOptions())) return null
    if (edit is BrowserAction && (demo || !allows(edit))) return null
    return when (edit) {
        BrowserAction.OWN -> BrowserReview(
            when {
                addOn.hosted || choice?.hosted == true -> "Use the hosted browser?"
                choice?.kind == BrowserKind.CLOUD -> "Return to the previous browser?"
                else -> "Use its own profile?"
            },
            when {
                choice?.kind == BrowserKind.COPY -> "$name will stop using its profile copy. The browser can restart and lose open pages."
                cloud?.all == true -> "$name will be an exception to the cloud default. Its previous browser settings may include a profile copy. Other Bots will keep their choices."
                else -> "$name will leave Browser Use Cloud and return to its previous browser. Other Bots will keep their choices."
            },
            if (choice?.kind == BrowserKind.CLOUD) "Leave cloud" else "Use own browser")
        BrowserAction.WINDOW -> {
            val verb = if (choice?.normalWindow == true) "Hide" else "Show"
            BrowserReview("$verb the Chrome window?",
                "$name’s browser may restart on the gateway. A visible window can show pages to people at that computer.",
                "$verb window")
        }
        BrowserAction.MANAGE -> BrowserReview("Let HQ manage this browser?",
            "Replace the current browser configuration for $name with a browser managed by HQ. This removes custom browser addresses and real-profile access. Finish any open work first.",
            "Let HQ manage")
        BrowserAction.CLOUD -> BrowserReview("Choose Browser Use Cloud?",
            "$name will browse through this gateway’s connected Browser Use account. The current browser will stop, overrides will be cleared and new sessions may incur charges.",
            "Use cloud")
        BrowserAction.ALL_ON -> BrowserReview("Use cloud for all Bots?",
            "Switch eligible Bots on this gateway to Browser Use Cloud, including new Bots. This may stop local browsers, replace their routing settings and incur charges. Review any skipped Bots after saving.",
            "Use for all")
        BrowserAction.ALL_OFF -> BrowserReview("Return cloud Bots to their own browsers?",
            "This affects every Bot on the gateway using Browser Use Cloud, including those switched individually. The account stays connected.",
            "Return Bots")
        BrowserAction.SET_UP -> BrowserReview("Connect Browser Use Cloud?",
            "The gateway checks the key with Browser Use and stores it for this gateway. Existing cloud selections can start using the account and incur charges.",
            "Verify and connect")
        BrowserAction.FORGET -> BrowserReview("Remove the gateway’s cloud key?",
            "This disconnects Browser Use Cloud for the entire gateway. Check any Bots set to cloud individually first. They may lose browser access. Removing the key does not cancel a plan.",
            "Remove key")
        Restriction.STOP_REAL_PROFILE -> BrowserReview(
            "Stop using the real profile?",
            "Turn off “Use my real browser profile” for $name. Hermes will stop requesting the default profile. Existing copies, browser addresses and management stay unchanged.",
            "Turn off",
        )
        Restriction.RESTRICT_PRIVATE_URLS -> BrowserReview(
            "Restrict private addresses?",
            "Turn off “Browser opens private addresses” for $name. Some private sites may stop working. Other tools and local routing stay unchanged.",
            "Restrict access",
        )
        DemoEdit.OWN -> BrowserReview("Use its own profile?",
            "$name will return to its separate browser on the gateway. A demo copy will be discarded.", "Use own profile")
        DemoEdit.COPY -> BrowserReview("Choose a demo copy?",
            "Preview a separate profile for $name. A real copy can give the Bot access to signed-in sites.", "Use demo copy")
        DemoEdit.REFRESH_COPY -> BrowserReview("Refresh the demo copy?",
            "Update the displayed copy time for $name. A real refresh replaces the Bot’s previous copy.", "Refresh copy")
        DemoEdit.WINDOW -> {
            val verb = if (choice?.normalWindow == true) "Hide" else "Show"
            BrowserReview("$verb the Chrome window?",
                "Preview this change for $name. Changing the window on a real gateway can restart the browser.", "$verb window")
        }
        DemoEdit.CLOUD -> BrowserReview("Choose Browser Use Cloud?",
            "$name will appear as a cloud Bot. Using a real cloud browser can incur charges.", "Preview cloud")
        DemoEdit.ALL_ON -> BrowserReview("Use cloud for all Bots?",
            "Preview a gateway-wide change. Eligible Bots will switch to the cloud. You can review the skipped Bots and choose exceptions afterward.", "Preview for all")
        DemoEdit.ALL_OFF -> BrowserReview("Return cloud Bots to their own browsers?",
            "Every demo Bot using Browser Use Cloud will return to its own browser, including Bots switched individually.", "Return Bots")
        DemoEdit.RESOLVE_OVERRIDE -> BrowserReview("Use the default browser?",
            "Preview how removing the managed address changes the effective browser for $name.", "Preview resolution")
        DemoEdit.TRANSFER -> BrowserReview("Let HQ manage this browser?",
            "Preview moving $name to its own HQ browser. A real transfer changes who controls the browser.", "Preview transfer")
        DemoEdit.OLDER_ADD_ON -> BrowserReview("Preview an older add-on?",
            "Hide profile choice and cloud status for all demo Bots. Their selections will be kept.", "Preview")
        DemoEdit.CURRENT_ADD_ON -> BrowserReview("Restore the current add-on?",
            "Show profile choice and cloud status again for all demo Bots.", "Restore")
        DemoEdit.RESET -> BrowserReview("Reset the demo?",
            "Restore the five fictional Bots and their original browser preferences.", "Reset demo")
    }
}
