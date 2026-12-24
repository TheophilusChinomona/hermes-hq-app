package com.hqbot.android.browserprefs

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserPolicyTest {
    private val addOn = BrowserAddOn(AddOnState.READY, choice = true, cloud = true, allBots = true)
    private fun choice() = JSONObject().put("schema", "hermes-hq-browser.choice.v1")
        .put("profile", "wren").put("mode", "own").put("changeable", true)
    private fun config() = JSONObject().put("use_real_profile", true)
        .put("allow_private_urls", true).put("auto_local_for_private_urls", false)
        .put("cloud_provider", " hq-browser-use ").put("engine", "Lightpanda")
        .put("cdp_url", "configured")
    private fun record(browser: JSONObject) = JSONObject().put("browser", browser)
        .put("security", JSONObject().put("allow_private_urls", false))

    @Test fun choiceAndCloudRequireACompatibleProtocolAndExplicitFeatures() {
        val flags = JSONObject().put("control", true).put("choice", false).put("cloud", true)
        val health = JSONObject().put("installed", true).put("protocol", 3).put("features", flags)
        val cloudOnly = BrowserWire.health(health)
        assertTrue(cloudOnly.canReadChoice)
        assertTrue(cloudOnly.canReadCloud)
        assertFalse(cloudOnly.allBots)
        flags.put("cloud", "true").put("cloud_all", true)
        assertFalse(BrowserWire.health(health).canReadChoice)
        assertFalse(BrowserWire.health(health).allBots)
        flags.put("control", false)
        assertEquals(AddOnState.UPDATE, BrowserWire.health(health).state)
        health.put("installed", false).put("drift", JSONArray().put("incompatible"))
        assertEquals(AddOnState.INCOMPATIBLE, BrowserWire.health(health).state)
        assertNull(BrowserWire.choice(choice(), "wren", BrowserWire.health(health)))
    }

    @Test fun ownershipAndSchemaMustMatchAndUnknownReasonsAreNeverEchoed() {
        assertNull(BrowserWire.choice(choice(), "herald", addOn))
        assertNull(BrowserWire.choice(choice().put("schema", "older"), "wren", addOn))
        val extra = "unexpected-gateway-text"
        val parsed = BrowserWire.choice(choice().put("blocked", extra).put("source", extra), "wren", addOn)
        assertEquals(BrowserKind.UNKNOWN, parsed?.kind)
        assertFalse(parsed.toString().contains(extra))
    }

    @Test fun hostedAndBlockedBrowsersNeverAcquireAChromeWindowOrImplicitTakeover() {
        val types = mapOf(
            "hosted" to BrowserKind.HOSTED, "cloud" to BrowserKind.CLOUD, "off" to BrowserKind.OFF,
            "starting" to BrowserKind.STARTING, "no_browser" to BrowserKind.NO_BROWSER,
            "camofox" to BrowserKind.CAMOFOX, "remote" to BrowserKind.REMOTE,
        )
        for ((raw, kind) in types) {
            val record = choice().put("blocked", raw).put("window", "normal")
                .put("changeable", false).put("can_take_over", true)
            val parsed = checkNotNull(BrowserWire.choice(record, "wren", addOn))
            assertEquals(kind, parsed.kind)
            assertFalse(parsed.localChrome)
            assertFalse(parsed.canTakeOver)
            assertNull(parsed.normalWindow)
        }
        val hosted = BrowserWire.choice(choice().put("mode", "copy"), "wren", addOn.copy(hosted = true))
        assertEquals(BrowserKind.HOSTED, hosted?.kind)
        val manual = choice().put("blocked", "real_profile").put("changeable", false).put("can_take_over", true)
        assertEquals(true, BrowserWire.choice(manual, "wren", addOn)?.canTakeOver)
    }

    @Test fun cloudReportsOnlyVerifiedConfigurationAndKnownBotNames() {
        val data = JSONObject().put("schema", "hermes-hq-browser.cloud.v1")
            .put("key_set", true).put("all", true)
            .put("skipped", JSONArray().put("ivy").put("ivy").put("unlisted").put(8).put("wren"))
        val roster = listOf("ivy", "wren")
        val cloud = checkNotNull(BrowserWire.cloud(data, addOn, roster))
        assertEquals(CloudReport(true, true, listOf("ivy", "wren"), 1), cloud)
        assertFalse(cloud.toString().contains("unlisted"))
        assertNull(BrowserWire.cloud(data, addOn.copy(allBots = false), roster)?.all)
        assertNull(BrowserWire.cloud(data.put("key_set", "true"), addOn, roster))
        assertNull(BrowserWire.cloud(data.put("key_set", true).put("schema", "unknown"), addOn, roster))
    }

    @Test fun policyCarriesIndependentConflictsAndDoesNotTreatMissingReadingsAsOff() {
        val browser = config()
        val status = JSONObject().put("real_browser_profile_blocker", "no_default_browser")
        val p = checkNotNull(BrowserWire.policy(record(browser), null, status))
        val report = BrowserReport("wren", addOn, BrowserChoice(BrowserKind.FIXED), null, p)
        assertEquals(Provider.BROWSER_USE, p.provider)
        assertEquals(
            listOf(BrowserConflict.OTHER_ADDRESS, BrowserConflict.CLOUD_PROFILE, BrowserConflict.ENGINE,
                BrowserConflict.NO_DEFAULT_BROWSER, BrowserConflict.CLOUD_ADDRESS,
                BrowserConflict.NO_LOCAL_ROUTE, BrowserConflict.BROWSER_EXCEPTION),
            report.conflicts(),
        )
        val off = report.copy(policy = p.copy(realProfile = false))
        assertEquals(listOf(BrowserConflict.CLOUD_ADDRESS, BrowserConflict.NO_LOCAL_ROUTE,
            BrowserConflict.BROWSER_EXCEPTION), off.conflicts())
        val absent = BrowserWire.policy(record(JSONObject()), null, null)
        assertNull(absent?.realProfile)
        assertNull(absent?.privateUrls)
        assertNull(absent?.localRouting)
        assertNull(absent?.hasAddress)
        assertEquals(Provider.UNKNOWN, absent?.provider)
        assertFalse(report.copy(policy = absent).permits(Restriction.RESTRICT_PRIVATE_URLS))
    }

    @Test fun managedConflictUsesAddOnOwnershipAndNeverExposesTheAddress() {
        val browser = config().put("cloud_provider", " CAMOFOX ").put("cdp_url", "private-marker")
        val policy = checkNotNull(BrowserWire.policy(record(browser), null, null))
        val report = BrowserReport("wren", addOn, BrowserChoice(BrowserKind.OWN, changeable = true), null, policy)
        assertEquals(Provider.CAMOFOX, policy.provider)
        assertTrue(BrowserConflict.HQ_ADDRESS in report.conflicts())
        assertFalse(BrowserConflict.CLOUD_PROFILE in report.conflicts())
        assertFalse(report.toString().contains("private-marker"))
        assertFalse(report.sections(false).toString().contains("private-marker"))
        for (provider in listOf("none", "off", "FALSE", "", " Local ")) {
            browser.put("cloud_provider", provider)
            assertEquals(Provider.LOCAL, BrowserWire.policy(record(browser), null, null)?.provider)
        }
    }

    @Test fun onlyInstalledBooleanFieldsWithCurrentBooleanValuesMayBeRestricted() {
        val real = JSONObject().put("type", "boolean")
        val urls = JSONObject().put("type", "boolean").put("managed", true)
        val schema = JSONObject().put("browser.use_real_profile", real).put("browser.allow_private_urls", urls)
        val browser = config()
        fun report() = BrowserReport("wren", addOn, null, null, BrowserWire.policy(record(browser), schema, null))
        assertTrue(report().permits(Restriction.STOP_REAL_PROFILE))
        assertFalse(report().permits(Restriction.RESTRICT_PRIVATE_URLS))
        real.put("type", "string")
        assertFalse(report().permits(Restriction.STOP_REAL_PROFILE))
        real.put("type", "boolean")
        browser.put("use_real_profile", "true")
        assertNull(report().policy?.realProfile)
        assertFalse(report().permits(Restriction.STOP_REAL_PROFILE))
        browser.put("use_real_profile", true).put("read_only", true)
        assertFalse(report().permits(Restriction.STOP_REAL_PROFILE))
        browser.put("read_only", "unknown")
        assertFalse(report().permits(Restriction.STOP_REAL_PROFILE))
    }

    @Test fun missingCloudSetupIsDistinctFromAnUnknownOrPerBotChoice() {
        val withoutAccount = BrowserReport(
            "wren", addOn, BrowserChoice(BrowserKind.OWN), CloudReport(false, true), null,
        )
        assertTrue(BrowserConflict.CLOUD_ACCOUNT in withoutAccount.conflicts())
        assertTrue(withoutAccount.copy(cloud = null).conflicts().isEmpty())
        assertTrue(withoutAccount.copy(cloud = CloudReport(false, false)).conflicts().isEmpty())
        assertTrue(BrowserConflict.CLOUD_ACCOUNT in withoutAccount.copy(
            cloud = CloudReport(false, false), choice = BrowserChoice(BrowserKind.CLOUD),
        ).conflicts())
    }
}
