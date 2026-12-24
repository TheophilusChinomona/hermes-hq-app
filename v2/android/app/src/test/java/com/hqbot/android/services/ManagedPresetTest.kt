package com.hqbot.android.services

import org.junit.Assert.*
import org.junit.Test

class ManagedPresetTest {
    private fun tool(slug: String, effect: String, active: Boolean = true, locked: Boolean = false,
                     old: Boolean = false) = ManagedTool(slug, slug, "", active, locked, effect, old)

    private val rules = ManagedRules(true, false, "v7", setOf("inspect", "retired", "hidden"), listOf(
        tool("inspect", "read", false), tool("update", "write"), tool("delete", "destructive"),
        tool("unclassified", "unknown"), tool("organization", "read", false, true),
        tool("retired", "write", false, old = true),
    ), false)

    private fun refused(block: () -> Any?) {
        try {
            block()
            fail("Expected review to reject this change")
        } catch (_: ServiceProblem) {}
    }

    @Test fun presetsProtectUnknownEffectsAndLeaveOtherPolicyEntriesAlone() {
        val preserved = setOf("retired", "hidden")
        assertEquals(preserved + listOf("update", "delete", "unclassified"), rules.preset(ManagedPreset.ReadOnly))
        assertEquals(preserved + listOf("delete", "unclassified"), rules.preset(ManagedPreset.NonDestructive))
        assertEquals(preserved, rules.preset(ManagedPreset.Allow))
        assertEquals(preserved + listOf("inspect", "update", "delete", "unclassified"), rules.preset(ManagedPreset.Block))
    }

    @Test fun oneChangeKeepsTheExpectedRevisionAndInventoryOrder() {
        val next = rules.preset(ManagedPreset.ReadOnly)
        val request = rules.toolChanges("gallery", next)
        assertEquals("v7", request.getString("expected_revision"))
        assertEquals(setOf("change", "expected_revision"), request.namesList().toSet())
        val change = request.getJSONObject("change")
        assertEquals("gallery", change.getString("connector"))
        assertEquals("tools", change.getString("type"))
        assertEquals(listOf("update", "delete", "unclassified", "retired", "hidden"), change.strings("disabled_tools"))
    }

    @Test fun noOpStaleDisabledAndLockedChangesAreRejected() {
        refused { rules.toolChanges("gallery", rules.disabled) }
        refused { rules.toolChanges("gallery", rules.disabled - "hidden") }
        refused { rules.toolChanges("gallery", rules.disabled - "retired") }
        refused { rules.toolChanges("gallery", rules.disabled + "organization") }
        refused { rules.change("gallery", true, "retired") }
        listOf(rules.copy(stale = true), rules.copy(revision = ""), rules.copy(locked = true), rules.copy(enabled = false)).forEach {
            refused { it.preset(ManagedPreset.Allow) }
            refused { it.toolChanges("gallery", rules.disabled + "update") }
        }
    }

    @Test fun readbackMustIncludeTheReceiptTheCompleteListAndCorrectEffectiveAccess() {
        val next = rules.preset(ManagedPreset.ReadOnly)
        val answer = obj("revision" to "v8")
        val saved = rules.copy(revision = "v8", disabled = next,
            tools = rules.tools.map { if (it.editable) it.copy(enabled = it.slug !in next) else it })
        assertTrue(saved.verifies(rules, next, answer))
        assertFalse(saved.verifies(rules, next, obj("revision" to "v9")))
        assertFalse(saved.copy(disabled = next - "hidden").verifies(rules, next, answer))
        assertFalse(saved.copy(tools = rules.tools).verifies(rules, next, answer))
        assertFalse(saved.copy(tools = saved.tools.drop(1)).verifies(rules, next, answer))
        assertFalse(saved.copy(revision = "v7").verifies(rules, next, obj("revision" to "v7")))
    }

    @Test fun ambiguousOrIncompleteToolInventoriesNeverEnableBatchAccess() {
        val list = listOf(obj("slug" to "delete", "facet" to "destructive"), obj("slug" to "delete"))
        val policy = obj("layers" to listOf(obj("kind" to "member", "revision" to "v1",
            "body" to obj("mode" to "deny", "tools" to obj("gallery" to listOf("hidden", 5))))))
        val inventory = obj("connector" to "gallery", "tools" to list)
        val invalid = readRules("gallery", policy, inventory)
        assertTrue(invalid.stale)
        assertTrue(invalid.locked)
        assertTrue(readRules("gallery", policy, inventory.put("tools", org.json.JSONArray().put(42))).stale)
    }
}
