package com.hqbot.android.projects

import com.hqbot.android.HqApi
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assert.fail

internal const val FIXTURE_NOW = 1_800_000_000_000L
internal const val DAY = 86_400_000L

internal fun fixtureChat(
    id: String = "sample",
    bot: String = "default",
    root: String = "/work/book",
    age: Long = 0,
) = ProjectChat(id, bot, "Chat $id", "Fictional preview", FIXTURE_NOW - age, root)

internal fun fixtureProject(
    id: String = "book",
    profile: String = "default",
    root: String = "/work/book",
    name: String = "Field guide",
    chats: List<ProjectChat> = emptyList(),
) = Project(id, name, profile, root, folders = if (root.isBlank()) emptyList() else listOf(ProjectFolder(root, primary = true)),
    chats = chats)

internal val passes = Checks(CheckState.Passed, 3, 0, 0)
internal val failsChecks = Checks(CheckState.Failed, 2, 1, 0)
internal val runningChecks = Checks(CheckState.Running, 2, 0, 1)
internal fun fixtureReview(state: PullState = PullState.Open, checks: Checks? = passes, manual: Boolean = false) =
    ReviewStatus(PullItem(state, 24, "example/field-guide", "draft/pages", "main", checks = checks), manual = manual)

internal fun expectProblem(contains: String, work: () -> Unit) {
    try {
        work()
        fail("Expected a project problem")
    } catch (e: ProjectFailure) {
        assertTrue("Unexpected problem: ${e.words}", e.words.contains(contains, ignoreCase = true))
    }
}

internal suspend fun expectWriteProblem(contains: String, work: suspend () -> Unit) {
    try {
        work()
        fail("Expected the write to be rejected")
    } catch (e: ProjectFailure) {
        assertTrue("Unexpected problem: ${e.words}", e.words.contains(contains, ignoreCase = true))
    }
}

/** Deliberately fails a demo test on any attempt to leave memory, including reads. */
internal open class FixtureApi(
    override val accountId: String = "sample-gateway",
    override val profile: String = "default",
    override val demo: Boolean = true,
) : HqApi {
    override val profiles = listOf("default", "ivy", "herald", "wren", "juno")

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("Unexpected request for $method $path")
    override suspend fun rpc(method: String, params: JSONObject): JSONObject =
        throw AssertionError("Unexpected RPC $method")
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Unexpected upload")
}
