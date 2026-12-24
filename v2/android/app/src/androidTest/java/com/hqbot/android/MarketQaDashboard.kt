package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.assertEquals

/** Only the gateway can supply the name and the selected profile. Register after the
 * response so the test cannot click a placeholder while the real SDK starts up. */
internal val folioScript = """
    (async function () {
      const {React, fetchJSON} = window.__HERMES_PLUGIN_SDK__;
      const url = "/api/plugins/folio-console/folio";
      const board = await fetchJSON(url + "?shelf=a&profile=writer");
      if (board.profile !== (window.__HQ_PAGE__.profile || "default")) throw new Error("Wrong folio");
      if (document.cookie) throw new Error("Unexpected cookies");
      const update = () => fetchJSON(url, {
        method: "PATCH", body: JSON.stringify({name: "Two blue prints"})
      }).catch(() => {});
      window.__HERMES_PLUGINS__.register("folio-console", () =>
        React.createElement("button", {
          style: {position:"fixed", inset:0, width:"100%", height:"100%"},
          onClick:update
        }, board.name));
    })();
""".trimIndent()

internal fun MarketQaUi.dashboardInteraction() {
    more()
    until { ui.runOnIdle { model().pluginIndex?.pages?.count { it.plugin == "folio-console" } == 2 } }
    val target = ui.runOnIdle {
        checkNotNull(model().pluginIndex).more.single { it.primary.plugin == "folio-console" }.primary.destination
    }
    activate(directoryRow(target))
    fun choose(from: String, to: String) {
        click(hasText("@$from") and hasContentDescription("Choose Bot"))
        click(hasAnyAncestor(isPopup()) and hasText("@$to"))
        find(hasText("@$to") and hasContentDescription("Choose Bot"))
    }
    fun open() {
        click(hasTestTag("plugin.open"), "load folio")
        find(hasTestTag("plugin.ready"))
    }
    fun request() {
        find(hasTestTag("plugin.web")).performTouchInput { click(center) }
        find(hasText("Review dashboard change") and hasAnyAncestor(isDialog()))
        find(hasText("PATCH /api/plugins/folio-console/folio"))
        find(hasText("Two blue prints", substring = true))
    }
    choose("default", "ivy")
    open()
    request()
    click(hasText("Cancel") and hasAnyAncestor(isDialog()))
    wire.settled()
    assertEquals(0, wire.count("rename ivy"))
    request()
    click(hasText("Submit once") and hasAnyAncestor(isDialog()), "rename ivy")
    until { wire.count("rename ivy") == 1 }
    choose("ivy", "default")
    open()
    assertEquals(2, wire.count("load folio"))
    click(hasText("Close dashboard"))
    find(hasTestTag("plugin.open"))
    assertOriginalState()
}
