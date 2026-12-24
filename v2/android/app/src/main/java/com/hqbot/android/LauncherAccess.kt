package com.hqbot.android

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.annotation.RequiresApi

internal const val LAUNCHER_PAGE = "app-icon"

internal enum class LauncherLook { System, Light, Dark }
internal data class LauncherDesign(val id: String, val title: String, val light: Int, val dark: Int)
internal data class LauncherIcon(val design: LauncherDesign, val look: LauncherLook) {
    val name get() = "com.hqbot.android.icons." + design.id + look.name
    val label get() = design.title + " · " + look.name

    fun picture(dark: Boolean) =
        if (look == LauncherLook.Dark || look == LauncherLook.System && dark) design.dark else design.light

    fun component(context: Context) = ComponentName(context.packageName, name)
}

internal val launcherChoices by lazy { launcherDesigns.flatMap { art -> LauncherLook.entries.map { LauncherIcon(art, it) } } }

/** Android owns this choice. A restore, an appearance reset or switching gateways never changes the launcher. */
internal class LauncherAccess(private val context: Context) {
    private val pm get() = context.packageManager

    @Suppress("DEPRECATION")
    fun current(): List<LauncherIcon> {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
        val names = pm.queryIntentActivities(intent, 0).mapTo(mutableSetOf()) { it.activityInfo.name }
        return launcherChoices.filter { it.name in names }
    }

    // Preserve the real MainActivity, the share target and explicit deep links. Only aliases change.
    fun apply(before: List<LauncherIcon>, chosen: LauncherIcon): List<LauncherIcon> = synchronized(lock) {
        require(chosen in launcherChoices)
        val enabled = current()
        if (enabled == before && enabled != listOf(chosen)) {
            val changes = buildList {
                if (chosen !in enabled) add(chosen.component(context) to PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
                for (item in enabled) if (item != chosen) {
                    add(item.component(context) to PackageManager.COMPONENT_ENABLED_STATE_DISABLED)
                }
            }
            if (Build.VERSION.SDK_INT >= 33) applyTogether(changes)
            else {
                // On older releases keep a launchable entry even if another write fails.
                // Selecting again repairs any duplicates after an interrupted change.
                for ((component, status) in changes) {
                    if (status == PackageManager.COMPONENT_ENABLED_STATE_DISABLED) check(chosen in current())
                    pm.setComponentEnabledSetting(component, status, PackageManager.DONT_KILL_APP)
                }
            }
        }
        current()
    }

    @RequiresApi(33)
    private fun applyTogether(changes: List<Pair<ComponentName, Int>>) {
        pm.setComponentEnabledSettings(changes.map { (name, value) ->
            PackageManager.ComponentEnabledSetting(name, value, PackageManager.DONT_KILL_APP)
        })
    }

    private companion object {
        val lock = Any()
    }
}
