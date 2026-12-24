package com.hqbot.android

import android.content.Intent
import android.content.pm.PackageManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LauncherDeviceTest {
    @Suppress("DEPRECATION")
    @Test fun everySystemLightAndDarkLauncherKeepsItsOwnResourceAndTarget() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val pm = context.packageManager
        assertEquals(20, launcherDesigns.size)
        assertEquals(60, launcherChoices.map { it.name }.distinct().size)
        val launch = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
        val provided = pm.queryIntentActivities(launch, PackageManager.MATCH_DISABLED_COMPONENTS)
        assertEquals(launcherChoices.map { it.name }.toSet(), provided.map { it.activityInfo.name }.toSet())
        for (entry in launcherChoices) {
            val item = provided.single { it.activityInfo.name == entry.name }
            assertEquals(MainActivity::class.java.name, item.activityInfo.targetActivity)
            assertNotNull(item.loadIcon(pm))
            assertEquals(if (entry.look == LauncherLook.Dark) entry.design.dark else entry.design.light, entry.picture(false))
            assertEquals(if (entry.look == LauncherLook.Light) entry.design.light else entry.design.dark, entry.picture(true))
        }
    }

    @Suppress("DEPRECATION")
    @Test fun onTheDisposablePhoneOnlySwitchLauncherAndRestoreSharingAndShortcutTargets() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(InstrumentationRegistry.getArguments().getString("fixtureLauncher") == "true" &&
            context.packageName == "com.hqbot.android.debug" && BuildConfig.DEBUG)
        val pm = context.packageManager
        val launcher = LauncherAccess(context)
        val before = launcher.current().single()
        val chosen = launcherChoices.first { it != before && it.design.id == "Mint" }
        val entries = listOf(before, chosen)
        val previous = entries.associate { it.component(context) to pm.getComponentEnabledSetting(it.component(context)) }
        val shortcuts = context.getSystemService(android.content.pm.ShortcutManager::class.java)
        val saved = shortcuts.dynamicShortcuts
        try {
            assertEquals(listOf(chosen), launcher.apply(listOf(before), chosen))
            assertEquals(listOf(chosen), launcher.apply(listOf(before), before))
            assertEquals(chosen.name, pm.getLaunchIntentForPackage(context.packageName)?.component?.className)
            val share = Intent(Intent.ACTION_SEND).setPackage(context.packageName).setType("text/plain")
            assertTrue(pm.queryIntentActivities(share, 0).any { it.activityInfo.name == MainActivity::class.java.name })
            updateShortcuts(context, entryRoutes.keys)
            assertTrue(shortcuts.dynamicShortcuts.isNotEmpty())
            assertTrue(shortcuts.dynamicShortcuts.all { it.activity == chosen.component(context) })
        } finally {
            for ((component, value) in previous) {
                pm.setComponentEnabledSetting(component, value, PackageManager.DONT_KILL_APP)
            }
            shortcuts.dynamicShortcuts = saved
        }
        assertEquals(listOf(before), launcher.current())
    }
}
