package com.hqbot.android.clawcatalog

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CatalogDirectoryTest {
    @Test fun scopesAndRoutesAreSeparateAndNeverRequestMoreAccess() {
        assertEquals(setOf("skills.install", "skills.update", "plugins.install", "plugins.setEnabled"),
            catalogWriteScopes.keys)
        assertTrue(catalogWriteScopes.values.all { it == "operator.admin" })
        assertTrue(catalogReadScopes.values.all { it == "operator.read" })
        assertTrue(catalogReadScopes.keys.intersect(catalogWriteScopes.keys).isEmpty())
        assertEquals(setOf("skills.status", "skills.skillCard", "skills.securityVerdicts", "skills.curator.status",
            "skills.search", "skills.detail", "skills.library.list", "skills.library.read", "tools.catalog",
            "plugins.list", "plugins.inspect", "plugins.catalog.get", "plugins.catalog.browse",
            "plugins.catalog.categories", "plugins.skills.read"), catalogReadScopes.keys)
        val fixture = CatalogFixture()
        assertTrue(fixture.reader.sections("other").isEmpty())
        fixture.denied += setOf("skills.status", "tools.catalog", "skills.library.list", "plugins.catalog.browse")
        assertEquals(listOf(CatalogSection.ClawHub), fixture.reader.sections(SKILLS_ROUTE))
        assertEquals(listOf(CatalogSection.Plugins), fixture.reader.sections(PLUGINS_ROUTE))
    }

    @Test fun queryAndCursorNeverShareTheWire(): Unit = runBlocking {
        CatalogQuery().skillParams().assertFields("limit" to 30)
        CatalogQuery("field notes").skillParams().assertFields("limit" to 30, "query" to "field notes")
        CatalogQuery("paper", CollectionFilter.Featured, "notes").pluginParams().assertFields(
            "pageSize" to 40, "intent" to "featured", "category" to "notes", "query" to "paper")
        CatalogQuery(cursor = "next-1").pluginParams().assertFields(
            "pageSize" to 40, "intent" to "all", "cursor" to "next-1")
        expectProblem(CatalogProblem.Incomplete) { CatalogQuery("ink", cursor = "next").pluginParams() }
        for (input in listOf("../notes", "file:notes", "https://example.com", "ink\nnotes", "sudo echo",
            "name=value", "token", "paper;open", "a".repeat(81), "a\u202Eb", "foo@example.com")) {
            assertFalse(input, validCatalogSearch(input))
        }
        assertTrue(validCatalogSearch("@ivy"))
        assertTrue(validCatalogSearch("night garden"))
        val fixture = CatalogFixture()
        expectProblem(CatalogProblem.Search) { fixture.reader.searchSkills(CatalogQuery("a/b")) }
        assertTrue(fixture.reads.isEmpty())
    }

    @Test fun publisherQualifiedReferencesStayDistinctAndSkipExternalDetails(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val search = fixture.reader.searchSkills(CatalogQuery("star"))
        assertEquals(listOf("@ivy/star-chart", "@wren/star-chart"), search.rows.map { it.card.id })
        val detail = fixture.reader.detail(search.rows.first(), "2.0.0")
        assertEquals("@ivy", detail.card.publisher)
        assertEquals("2.0.0", detail.activeVersion)
        assertEquals(listOf("2.1.0", "2.0.0"), detail.versions)
        assertTrue(detail.change is CatalogChange.InstallSkill)
        fixture.reads.single { it.first == "skills.detail" }.second.assertFields(
            "slug" to "@ivy/star-chart", "version" to "2.0.0")
        assertNull(fixture.reader.detail(search.rows.last()).change)

        fixture.intercept = { method, reply ->
            if (method == "skills.search") reply.put("results", JSONArray()
                .put(JSONObject().put("slug", "paper").put("installRef", "skills-sh:ivy/paper"))
                .put(JSONObject().put("slug", "sound").put("installOnly", true))
                .put(JSONObject().put("slug", "garden").put("registry", "other")))
        }
        val before = fixture.reads.size
        val external = fixture.reader.searchSkills(CatalogQuery())
        assertEquals(3, external.rows.size)
        for (item in external.rows) assertNull(fixture.reader.detail(item).change)
        assertEquals(listOf("skills.search"), fixture.reads.drop(before).map { it.first })
    }

    @Test fun statusFiltersAndDocumentsStayWithTheAgentAndPlugin(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val installed = fixture.reader.directory(CatalogSection.Skills)
        assertEquals("Ready", installed.rows.single { it.card.id == "field-notes" }.card.state)
        assertEquals("Disabled", installed.rows.single { it.card.id == "color-swatches" }.card.state)
        val missing = installed.rows.single { it.card.id == "leaf-press" } as InstalledSkill
        assertEquals("Needs setup", missing.card.state)
        assertEquals("press, roller", missing.missing.single().second)
        assertTrue(missing.card.matches("Bundled"))
        val detail = fixture.installedSkill()
        assertTrue(fixture.reader.document(detail, CatalogPanel.SkillCard).contains("observation"))
        fixture.reads.last().second.assertFields("agentId" to "otto", "skillKey" to "field-notes")
        val plugin = fixture.installedPlugin()
        val panel = plugin.panels.filterIsInstance<CatalogPanel.BundledSkill>().single()
        assertTrue(fixture.reader.document(plugin, panel).contains("Choose one work"))
        fixture.reads.last().second.assertFields("source" to "installed", "pluginId" to "gallery",
            "skillName" to "exhibit-labels")
        expectProblem(CatalogProblem.Changed) { fixture.reader.document(plugin, panel.copy(skill = "other")) }
        assertFalse(fixture.reads.any { it.first in catalogWriteScopes })
    }

    @Test fun pluginCategoriesAndCursorAreGatewayProvided(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val first = fixture.reader.directory(CatalogSection.Catalog)
        assertEquals("more", first.nextCursor)
        assertEquals(listOf("notes", "audio"), first.categories.map { it.first })
        val next = fixture.reader.directory(CatalogSection.Catalog, CatalogQuery(cursor = first.nextCursor))
        assertNull(next.nextCursor)
        assertTrue(first.rows.none { a -> next.rows.any { b -> a.card.id == b.card.id } })
        fixture.reads.last().second.assertFields("intent" to "all", "pageSize" to 40, "cursor" to "more")
        val audio = fixture.reader.directory(CatalogSection.Catalog, CatalogQuery(category = "audio"))
        assertEquals(listOf("catalog:bird-calls", "catalog:sound-book"), audio.rows.map { it.card.id })
        val result = fixture.reader.directory(CatalogSection.Catalog, CatalogQuery("atlas"))
        assertEquals("catalog:paper-atlas", result.rows.single().card.id)
    }

    @Test fun libraryAndToolDrilldownsAreReadOnly(): Unit = runBlocking {
        val fixture = CatalogFixture()
        val team = fixture.reader.directory(CatalogSection.Library, CatalogQuery(scope = LibraryScope.Team)).rows.single()
        fixture.reads.last().second.assertFields("scope" to "team")
        assertEquals("Ivy", team.card.publisher)
        val detail = fixture.reader.detail(team)
        fixture.reads.last().second.assertFields("skillId" to "team-ink")
        assertEquals("3", detail.card.version)
        assertTrue(detail.panels.any { it.title == "Revisions" })
        assertNull(detail.change)
        val tool = fixture.reader.directory(CatalogSection.Tools).rows.single()
        fixture.reads.last().second.assertFields("agentId" to "otto", "includePlugins" to true)
        val toolDetail = fixture.reader.detail(tool)
        assertEquals("Basic", toolDetail.overview.single { it.first == "Default profiles" }.second)
        assertTrue((toolDetail.panels.first() as CatalogPanel.ListPanel).rows.single().second.contains("Required"))
        assertNull(toolDetail.change)
    }

    @Test fun mismatchedOwnershipPrivateRecordsAndDuplicatesDoNotBecomeValidTargets(): Unit = runBlocking {
        val fixture = CatalogFixture()
        for (key in listOf("accountId", "agentId", "profileId", "effectiveAgentId", "gatewayAccountId")) {
            fixture.intercept = { _, reply -> reply.put(key, "another") }
            expectProblem(CatalogProblem.Access) { fixture.reader.skills() }
        }
        fixture.intercept = { _, reply -> reply.put("private", true) }
        expectProblem(CatalogProblem.Private) { fixture.reader.plugins() }
        fixture.intercept = { _, reply ->
            val rows = reply.getJSONArray("skills")
            rows.put(rows.getJSONObject(0))
            rows.getJSONObject(1).put("redacted", true)
        }
        val list = fixture.reader.skills()
        assertFalse(list.complete)
        assertFalse(list.mutationsAllowed)
        assertEquals(listOf("color-swatches"), list.rows.map { it.card.id })
        fixture.intercept = { _, reply -> reply.put("skills", "invalid") }
        expectProblem(CatalogProblem.Incomplete) { fixture.reader.skills() }
    }

    @Test fun privateAndExecutableContentNeverBecomesAReaderOrAction(): Unit = runBlocking {
        for (value in listOf("notes\u202Eabc", "https://example.com", "token\ncontinued", "authorization header",
            "file:document", "sudo execute", "api_key=example", "a".repeat(50), "<script>")) {
            assertNull(value, catalogText(value, 200, multiline = true))
        }
        val fixture = CatalogFixture()
        fixture.intercept = { method, reply ->
            if (method == "plugins.inspect") reply.put("reviewToken", "hidden-review")
                .put("credentials", JSONArray().put(JSONObject().put("value", "hidden-value")))
            if (method == "plugins.skills.read") reply.getJSONArray("files").getJSONObject(0).put("executable", true)
        }
        val plugin = fixture.installedPlugin()
        assertFalse(plugin.toString().contains("hidden-"))
        expectProblem(CatalogProblem.NoDocument) {
            fixture.reader.document(plugin, plugin.panels.filterIsInstance<CatalogPanel.BundledSkill>().single())
        }
    }

    @Test fun safeDocumentsAndDependencyVersionsArePlainData() {
        val document = JSONObject().put("content", "Open the [field guide](https://example.com/guide).")
        assertEquals("Open the field guide.", document.documentText("content"))
        assertNull(document.put("content", "First line\npassword\nanother line").documentText("content"))
        val spec = JSONObject().put("dependencies", JSONArray().put("ink")
            .put(JSONObject().put("name", "paper-index").put("version", "1.2.0")))
        assertEquals(listOf("ink", "paper-index · 1.2.0"), spec.dependencyList())
        assertEquals(listOf("ink · 2.0.1"), JSONObject().put("dependencies",
            JSONObject().put("ink", "2.0.1")).dependencyList())
        spec.getJSONArray("dependencies").getJSONObject(1).put("path", "../other")
        assertNull(spec.dependencyList())
    }
}
