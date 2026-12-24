package com.hqbot.android.profiles

import com.hqbot.android.GatewayError
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal sealed interface ProfileResult {
    data class Saved(val directory: ProfileDirectory, val demoChange: DemoProfileChange? = null,
                     val stylePending: Boolean = false) : ProfileResult
    data class CostReview(val review: ProfileReview, val warning: String) : ProfileResult
    data class Unconfirmed(
        val message: String,
        val receipt: ProfileReceipt? = null,
        val directory: ProfileDirectory? = null,
    ) : ProfileResult
}

// Keep only identity evidence from the response. A later manual check can read again,
// but never infer a successful write from a missing Bot or a similar title alone.
internal class ProfileReceipt(
    val owner: Any,
    private val change: ProfileChange,
    private val installation: String?,
    private val path: String?,
    private val writtenRevision: Long?,
) {
    fun matches(directory: ProfileDirectory): Boolean {
        if (directory.installation != installation || directory.readOnlyReason != null || directory.rows.isEmpty()) return false
        val old = change.target
        if (directory.unfinished.any { it.equals(old?.id, true) || it.equals(change.resultId, true) }) return false
        if (change is ProfileChange.Delete) {
            return directory.rows.none { it.id.equals(change.target.id, true) } &&
                (path == null || path == change.target.path)
        }
        val bot = directory.find(change.resultId ?: return false) ?: return false
        if (bot.identityIssue != null || bot.primary || bot.path == null || path != null && path != bot.path) return false
        if (old?.chatId != null && old.chatId != bot.chatId) return false
        if (change !is ProfileChange.Rename && old != null && bot.path != old.path) return false
        return when (change) {
            is ProfileChange.Create -> (change.source?.let { bot.choice == it.choice } ?: true) &&
                (change.about.isEmpty() || bot.description == change.about)
            is ProfileChange.Edit -> bot.title == change.title.trim() && bot.description == change.description.trim() &&
                (writtenRevision == null || writtenRevision == bot.revision)
            is ProfileChange.Transfer -> bot.choice == change.source.choice && bot.title == change.target?.title
            is ProfileChange.Rename -> directory.rows.none { it.id.equals(change.target.id, true) } &&
                (change.target.editableMeta?.containsKey("title") != true || bot.title == change.target.title)
            is ProfileChange.Delete -> false
        }
    }
}

private fun ProfileChange.Create.params() = JSONObject().apply {
    // Only a separately reviewed Duplicate request may invoke the built-in
    // same-gateway configuration copy. A template always creates a fresh Bot.
    put("name", handle)
    put("description", about)
    put("no_alias", true)
    put("no_skills", !duplicate)
    put("share_auth", false)
    put("mirror_credentials", false)
    put("clone_config", duplicate)
    put("clone_all", false)
    put("clone_channels", false)
    put("sync_imports", false)
    if (duplicate) {
        put("clone_from", requireNotNull(source).id)
        return@apply
    }
    if (template.instructions.isNotEmpty()) put("soul", template.instructions)
    source?.choice?.let {
        put("model", it.model)
        put("provider", it.provider)
    }
}

private fun ProfileChange.Edit.params(): JSONObject {
    val meta = JSONObject()
    for ((key, value) in requireNotNull(target.editableMeta)) meta.put(key, value)
    if (titleChanged) meta.put("title", title.trim())
    if (descriptionChanged) meta.put("description", description.trim())
    return JSONObject().apply {
        put("name", target.id)
        put("ui_meta", JSONObject().put(BOT_META, meta))
        put("ui_meta_expected_revisions", JSONObject().put(BOT_META, requireNotNull(target.revision)))
        if (descriptionChanged) put("description", description.trim())
    }
}

private fun ProfileChange.Transfer.params(approvedCost: Boolean): JSONObject {
    val pair = requireNotNull(source.choice)
    return JSONObject().apply {
        put("name", requireNotNull(target).id)
        put("model", pair.model)
        put("provider", pair.provider)
        put("confirm_expensive_model", approvedCost)
    }
}

private const val UNKNOWN_RESULT =
    "The gateway didn’t confirm the change. Check the directory before making another change. Nothing will be sent again."
private const val CHECK_RESULT =
    "The gateway accepted the change, but the directory hasn’t confirmed it yet. Check again after the gateway refreshes."

/** One manager and one immutable connection context. Only explicit submit calls can mutate. */
internal class ProfileSession(
    private val api: HqApi,
    private val protectedIds: () -> Set<String>,
    private val demoState: ProfileDemoState = ProfileDemoState(),
    private val isCurrent: () -> Boolean = { true },
) {
    private val account = api.accountId
    private val current = api.profile
    private val owner = Any()
    val demo = api.demo

    fun policy() = ProfilePolicy(current, protectedIds(), if (demo) emptySet() else api.profiles.toSet())

    fun review(directory: ProfileDirectory, change: ProfileChange) = ProfileReview(change, directory.installation, owner)

    private suspend fun checkContext() {
        currentCoroutineContext().ensureActive()
        if (!isCurrent() || api.accountId != account || api.profile != current || api.demo != demo) {
            throw ProfileIssue("The gateway or current Bot changed. Open Bot Profiles again.")
        }
    }

    private fun visible(directory: ProfileDirectory) = if (api.readOnly)
        directory.copy(readOnlyReason = "This connection is read-only.") else directory

    suspend fun read(): ProfileDirectory {
        checkContext()
        if (demo) return visible(demoState.directory)
        // GET provides unfinished deletes and gateway activity. The RPC supplies the
        // canonical identity, active work and revisions. Never retain session contents.
        val registry = readPart { api.request("/api/profiles", profile = current) }
        checkContext()
        val roster = readPart { api.rpc("profiles.list", JSONObject().put("include_sessions", true)) }
        checkContext()
        val directory = withContext(Dispatchers.Default) { parseProfiles(registry, roster) }
        checkContext()
        return visible(directory)
    }

    private suspend fun readPart(block: suspend () -> JSONObject): JSONObject? = try {
        block()
    } catch (_: TimeoutCancellationException) {
        currentCoroutineContext().ensureActive()
        null
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null // One available list still supports discovery. Mutations require both.
    }

    suspend fun submit(
        review: ProfileReview,
        typed: String,
        stillApproved: () -> Boolean = { true },
    ): ProfileResult {
        review.consume(typed, owner)
        val change = review.change
        val fresh = read()
        if (fresh.installation != review.installation) throw ProfileIssue(STALE_BOT)
        change.problem(fresh, policy())?.let { throw ProfileIssue(it) }
        checkContext()
        if (api.readOnly) throw ProfileIssue("This connection is read-only.")
        if (!stillApproved()) throw ProfileIssue("Review this change again before continuing.")
        if (demo) {
            val event = demoState.apply(change)
            return ProfileResult.Saved(demoState.directory, event)
        }

        val response = try {
            when (change) {
                is ProfileChange.Create -> api.rpc("profiles.create", change.params())
                is ProfileChange.Edit -> api.rpc("profiles.configure", change.params())
                is ProfileChange.Transfer -> api.rpc("profiles.configure", change.params(review.approveModelCost))
                is ProfileChange.Rename -> api.request(
                    "/api/profiles/${change.target.id}", "PATCH",
                    JSONObject().put("new_name", change.next), profile = change.target.id,
                )
                is ProfileChange.Delete -> api.request(
                    "/api/profiles/${change.target.id}", "DELETE", profile = change.target.id,
                )
            }
        } catch (_: TimeoutCancellationException) {
            checkContext()
            return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            checkContext()
            // Never print raw gateway errors, server paths or arbitrary response data.
            when ((error as? GatewayError)?.code) {
                401, 403 -> throw ProfileIssue("This account can’t make that change. Check gateway access.")
                400, 422, 4062 -> throw ProfileIssue("The gateway refused these details. Check the fields and handle.")
                409 -> throw ProfileIssue("This Bot is busy or the handle changed. Refresh before trying again.")
                404, 405, 501, -32601 -> throw ProfileIssue("The Bot or this operation is unavailable on the gateway. Refresh to check.")
                else -> return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
            }
        }
        checkContext()
        val applied = response.optJSONObject("applied")
        val expectedName = if (change is ProfileChange.Delete) change.target.id else change.resultId
        if (response.has("name") && response.opt("name") != expectedName) {
            return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
        }
        if (change is ProfileChange.Transfer && response.opt("confirm_required") == true) {
            if (response.opt("ok") != false || applied?.opt("model") == true) {
                return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
            }
            if (review.approveModelCost) throw ProfileIssue("The gateway still requires confirmation. Check the model in Bot Info.")
            val warning = response.stringField("confirm_message")
                ?.takeIf { it.length <= 320 && "://" !in it && !it.contains('@') && it.split(' ').all { word -> word.length < 46 } }
                ?: "Hermes flagged this model as more expensive. It may increase costs for this Bot’s chats and jobs."
            return ProfileResult.CostReview(ProfileReview(change, review.installation, owner, approveModelCost = true), warning)
        }
        val path = response.stringField("path")
        // ProfilesCreateResult makes 'ok' optional. Accept that shape only with the
        // full identity and sharing report, still subject to the directory check.
        val creationReceipt = change is ProfileChange.Create && !response.has("ok") &&
            response.opt("name") == change.handle && path != null && response.optJSONObject("mirrored") != null
        if (response.opt("ok") != true && !creationReceipt) {
            if (applied?.optJSONObject("ui_meta_conflicts") != null && applied.opt("description") != true) {
                throw ProfileIssue(STALE_BOT)
            }
            return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
        }
        if (response.has("path") && path == null) return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
        when (change) {
            is ProfileChange.Create -> {
                if (response.opt("name") != change.handle) return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
                val mirrored = response.optJSONObject("mirrored")
                // Even with both credential options off a Bot without an auth file
                // may use the gateway's default provider sign-in. The current Hermes
                // receipt identifies that outcome independently from an auth copy.
                val receipt = response.optJSONObject("receipt")
                val report = receipt?.optJSONObject("mirrored")
                val verified = response.opt("ok") == true && path != null && receipt?.opt("path") == path &&
                    receipt.optJSONArray("shared_channels")?.length() == 0 && report != null &&
                    listOf("auth", "env", "voice").all { key -> report.has(key) && report.opt(key) == mirrored?.opt(key) }
                val inherited = verified && mirrored?.opt("auth") == "shared"
                if (mirrored != null && listOf("auth", "env", "voice").any {
                        mirrored.has(it) && mirrored.opt(it) != false && !(it == "auth" && inherited)
                    } || receipt?.has("shared_channels") == true && receipt.optJSONArray("shared_channels")?.length() != 0) {
                    return ProfileResult.Unconfirmed(
                        "The gateway reported unexpected sharing for @${change.handle}. Check its access before using this Bot.",
                    )
                }
                if (change.duplicate && (!verified || receipt?.opt("source_label") != change.source?.id)) {
                    return ProfileResult.Unconfirmed(
                        "Couldn’t verify the source of @${change.handle}. Check its settings and access before using it.",
                    )
                }
                if (change.template.instructions.isNotEmpty() && response.opt("soul_written") != true ||
                    !change.duplicate && change.source != null && response.opt("model_set") == false) {
                    return ProfileResult.Unconfirmed(
                        "The gateway created @${change.handle} but didn’t confirm every starter setting. Check Bot Info before continuing.",
                    )
                }
            }
            is ProfileChange.Edit -> if (applied == null || applied.opt("ui_meta") != true || applied.optJSONObject("ui_meta_conflicts") != null ||
                change.descriptionChanged && applied.opt("description") != true) {
                return ProfileResult.Unconfirmed("Some fields may have changed. Check this Bot’s name and description in the directory.")
            }
            is ProfileChange.Transfer -> if (applied?.opt("model") != true) return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
            is ProfileChange.Rename -> if (response.opt("name") != change.next) return ProfileResult.Unconfirmed(UNKNOWN_RESULT)
            is ProfileChange.Delete -> Unit
        }
        val revision = (applied?.optJSONObject("ui_meta_revisions")?.opt(BOT_META) as? Number)?.toLong()
        val receipt = ProfileReceipt(owner, change, review.installation, path, revision)
        val saved = checkResult(receipt)
        return if (change is ProfileChange.Create && change.duplicate && saved is ProfileResult.Saved)
            styleCopy(change, saved, receipt, stillApproved) else saved
    }

    // Follow a verified duplicate with one revision-guarded appearance write. Recovery
    // stays read-only, including when the second write loses its acknowledgement.
    private suspend fun styleCopy(
        change: ProfileChange.Create, saved: ProfileResult.Saved, receipt: ProfileReceipt, stillApproved: () -> Boolean,
    ): ProfileResult.Saved {
        val incomplete = saved.copy(stylePending = true)
        val from = change.source ?: return incomplete
        val after = saved.directory
        val new = after.find(change.handle) ?: return incomplete
        if (after.find(from.id) != from || new.working || !stillApproved() || api.readOnly) return incomplete
        val body = from.duplicateStyleBody(new) ?: return incomplete
        return try {
            checkContext()
            val reply = api.rpc("profiles.configure", body)
            if (!com.hqbot.android.metaAccepted(reply, body)) return incomplete
            val checked = read()
            val target = checked.find(change.handle)
            if (!receipt.matches(checked) || target == null || target.chatId != new.chatId ||
                target.title != from.copyTitle() || target.revision == null || target.revision <= 0 ||
                (target.style?.headRevision ?: 0L) <= 0L || from.style?.sameAppearance(target.style) != true)
                incomplete else ProfileResult.Saved(checked)
        } catch (_: TimeoutCancellationException) {
            checkContext()
            incomplete
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            checkContext()
            incomplete
        }
    }

    /** This is also the sole recovery action after an uncertain response. It never writes. */
    suspend fun checkResult(receipt: ProfileReceipt): ProfileResult {
        if (receipt.owner !== owner) throw ProfileIssue("Check this change in the original account.")
        val after = try {
            read()
        } catch (_: ProfileIssue) {
            checkContext()
            null
        }
        return if (after != null && receipt.matches(after)) ProfileResult.Saved(after)
        else ProfileResult.Unconfirmed(CHECK_RESULT, receipt, after)
    }
}
