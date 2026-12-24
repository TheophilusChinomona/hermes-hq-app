package com.hqbot.android.groups

import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal data class MembershipPatch(
    val profile: String, val binding: String, val revision: Long,
    val before: JSONObject?, val after: JSONObject,
)

internal class GroupRepository(val gateway: GroupGateway) {
    val hosted = HostedGroups(gateway)
    private var catalog: GroupIndex? = null

    suspend fun index(): GroupIndex {
        val profiles = gateway.registry()
        val mirror = GroupMirror(profiles)
        val rooms = mutableListOf<GroupRoom>()
        val reasons = linkedSetOf<String>()
        var primaryFeatures = GroupFeatures(known = false, readOnly = true)
        val owners = (listOf(profiles.owner) + profiles.bots.map { it.profile }).filter { it in gateway.profiles }.distinct()
        for (owner in owners) {
            val caps = try {
                gateway.capabilities(owner)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                gateway.guard()
                reasons += "Some group actions couldn’t be checked. Refresh to try again."
                GroupFeatures(known = false, readOnly = true)
            }
            if (owner == profiles.owner) primaryFeatures = caps.copy(readOnly = caps.readOnly ||
                profiles.readOnly || profiles.bot(owner)?.readOnly != false || !profiles.valid)
            try {
                rooms += hosted.list(owner, profiles, caps)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                gateway.guard()
                reasons += "Some hosted groups couldn’t be loaded. Refresh to check the list."
                // Keep the old rows, with every shared control disabled.
                rooms += catalog?.rooms.orEmpty().filter { it.hosted && it.owner == owner }.map { it.copy(readOnly = true) }
                if (owner == profiles.owner) primaryFeatures = primaryFeatures.copy(known = false, readOnly = true)
            }
        }
        rooms += mirror.records.values.map {
            it.room.copy(readOnly = it.room.readOnly || !primaryFeatures.known || primaryFeatures.readOnly)
        }
        if (!mirror.writable && (mirror.records.isNotEmpty() || primaryFeatures.absent)) reasons += mirror.reason
        if (!profiles.valid) reasons += "Refresh the Bot list to check the primary gateway."
        if (profiles.readOnly) reasons += READ_ONLY
        return GroupIndex(rooms, profiles.bots, profiles.owner, primaryFeatures,
            mirror.writable && primaryFeatures.known && !primaryFeatures.readOnly &&
                gateway.policy.sessions != GroupSessionProtocol.Unavailable,
            reasons.joinToString(" "), profiles.install).also { catalog = it }
    }

    private suspend fun appPermission(owner: String): Boolean {
        val caps = try {
            gateway.capabilities(owner)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            gateway.guard()
            return false
        }
        return caps.known && !caps.readOnly
    }

    suspend fun requireMemberPermission(seat: Seat) {
        requireGroup(seat.canDrive && seat.binding.isNotEmpty() &&
            gateway.policy.sessions != GroupSessionProtocol.Unavailable, UNAVAILABLE)
        requireGroup(appPermission(seat.profile), READ_ONLY)
    }

    suspend fun fresh(room: GroupRoom): AppRecord {
        requireGroup(!room.hosted)
        val mirror = GroupMirror(gateway.registry())
        val record = mirror.records[room.key] ?: refuse("This group is no longer available here.")
        requireGroup(record.room.ownerBinding == room.ownerBinding, SCOPE_CHANGED)
        val locked = record.room.readOnly || !appPermission(room.owner)
        return if (locked) record.copy(room = record.room.copy(readOnly = true)) else record
    }

    suspend fun create(
        opened: GroupIndex, name: String, picked: List<String>, id: String, picture: String? = null,
        onReady: suspend () -> Unit,
    ): GroupRoom = gateway.changing {
        requireGroup(picture == null || picture.roomPicture(), "Choose a smaller group photo.")
        val seats = rosterFor(picked, opened.bots)
        val recent = index()
        requireGroup(recent.primary == opened.primary && recent.install == opened.install &&
            recent.bots.singleOrNull { it.profile == recent.primary }?.binding ==
                opened.bots.singleOrNull { it.profile == opened.primary }?.binding &&
            recent.features.known && !recent.features.readOnly && opened.features.known && !opened.features.readOnly &&
            rosterFor(picked, recent.bots) == seats, CHANGED)
        val asHosted = opened.features.hosts(picked)
        requireGroup(recent.features.hosts(picked) == asHosted && id.profileId(), CHANGED)
        val existing = recent.rooms.singleOrNull { it.hosted == asHosted && it.owner == recent.primary && it.id == id }
        if (existing != null) {
            requireGroup(existing.name == name && existing.members.map { it.profile } == picked &&
                (asHosted || existing.picture == picture), CHANGED)
            return@changing existing
        }
        nextNameIssue(name, recent.rooms)?.let { refuse(it) }
        requireGroup(name == name.messageName(), CHANGED)
        val binding = recent.bots.single { it.profile == recent.primary }.binding
        if (asHosted) {
            onReady()
            hosted.create(id, name, seats, recent.primary, binding)
        } else {
            requireGroup(opened.mirrorWritable && recent.mirrorWritable, NO_REVISION)
            val mirror = GroupMirror(gateway.registry())
            requireGroup(mirror.writable && mirror.profiles.bot(recent.primary)?.binding == binding &&
                rosterFor(picked, mirror.profiles.bots) == seats, CHANGED)
            val room = GroupRoom(recent.primary, id, name, seats, 0, hosted = false, ownerBinding = binding, picture = picture)
            requireGroup(room.key !in mirror.records, CHANGED)
            val record = AppRecord(room, emptyList(), JSONObject())
            onReady()
            change(mirror, null, record)?.room ?: refuse(UNCONFIRMED)
        }
    }

    suspend fun editApp(
        before: GroupView, name: String = before.room.name, picked: List<Seat>? = null,
        detect: Boolean = before.room.holdDetection, disband: Boolean = false, picture: String? = before.room.picture,
    ): GroupRoom? {
        requireGroup(!before.room.hosted && before.idle && before.writable, BUSY)
        val mirror = GroupMirror(gateway.registry())
        val current = mirror.records[before.room.key] ?: refuse(CHANGED)
        val room = current.room
        verifySameRoom(before.room, room, checkLast = true)
        val seats = if (picked == null) room.members else {
            requireGroup(room.editableRoster &&
                rosterFor(picked.map { it.profile }, mirror.profiles.bots, room.members) == picked, CHANGED)
            picked
        }
        requireGroup(name == name.messageName() && name.isNotBlank(), CHANGED)
        val next = if (disband) null else current.copy(room = room.copy(name = name,
            id = if (room.id.isEmpty() && name != room.name) room.localId else room.id,
            members = seats, holdDetection = detect, picture = picture))
        return change(mirror, current, next)?.room
    }

    private fun patches(profiles: GroupProfiles, old: GroupRoom?, new: GroupRoom?): List<MembershipPatch> {
        if (old?.name == new?.name && old?.members == new?.members) return emptyList()
        val changes = mutableListOf<MembershipPatch>()
        for ((name, row) in profiles.rows) {
            val meta = row.obj("ui_meta").optJSONObject(BOT_META)
            val original = meta ?: JSONObject()
            val current = original.memberGroups()
            val keep = new?.members?.any { !it.remote && it.profile == name } == true
            val next = current.mapNotNull { group ->
                if (group != old?.name) group else if (keep) new?.name else null
            }.distinct().toMutableList()
            if (keep && new != null && new.name !in next) next += new.name
            if (next == current) continue
            val bot = profiles.bot(name) ?: refuse(CHANGED)
            requireGroup(!bot.readOnly, READ_ONLY)
            val revision = profiles.revision(name, BOT_META) ?: refuse(NO_REVISION)
            changes += MembershipPatch(name, bot.binding, revision, meta, original.withGroups(next))
        }
        return changes
    }

    private suspend fun configure(name: String, key: String, value: Any, expected: Long) {
        requireGroup(appPermission(name), READ_ONLY)
        val reply = gateway.call("profiles.configure", json("name" to name, "ui_meta" to json(key to value),
            "ui_meta_expected_revisions" to json(key to expected)))
        val applied = reply.obj("applied")
        requireGroup(!applied.obj("ui_meta_conflicts").has(key), CHANGED)
        requireGroup(applied.flag("ui_meta") && applied.obj("ui_meta_revisions").count(key) == expected + 1, UNCONFIRMED)
    }

    private suspend fun rollback(applied: List<MembershipPatch>, before: GroupMirror) {
        var incomplete = false
        for (patch in applied.asReversed()) {
            try {
                val fresh = gateway.registry()
                requireGroup(fresh.writable && fresh.bot(patch.profile)?.binding == patch.binding &&
                    fresh.bot(patch.profile)?.readOnly == false &&
                    fresh.revision(fresh.owner, GROUP_META) == before.profiles.revision(before.profiles.owner, GROUP_META) &&
                    fresh.revision(patch.profile, BOT_META) == patch.revision + 1 &&
                    stableJson(fresh.value(patch.profile, BOT_META)) == stableJson(patch.after), CHANGED)
                configure(patch.profile, BOT_META, patch.before ?: JSONObject.NULL, patch.revision + 1)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                incomplete = true
            }
        }
        if (incomplete) refuse("Some Bot memberships changed during save. Review this group on the gateway.")
    }

    private suspend fun change(mirror: GroupMirror, before: AppRecord?, next: AppRecord?): AppRecord? {
        if (next != null) nextNameIssue(next.room.name, mirror.records.values.map { it.room }, before?.room?.key)
            ?.let { refuse(it) }
        val profiles = mirror.profiles
        val value = mirror.build(before, next, System.currentTimeMillis())
        val rev = profiles.revision(profiles.owner, GROUP_META) ?: refuse(NO_REVISION)
        val steps = patches(profiles, before?.room, next?.room)
        requireGroup(appPermission(profiles.owner) && steps.all { appPermission(it.profile) }, READ_ONLY)
        val done = mutableListOf<MembershipPatch>()
        try {
            for (step in steps) {
                configure(step.profile, BOT_META, step.after, step.revision)
                done += step
                val fresh = gateway.registry()
                requireGroup(fresh.bot(step.profile)?.binding == step.binding && fresh.writable &&
                    fresh.revision(step.profile, BOT_META) == step.revision + 1 &&
                    stableJson(fresh.value(step.profile, BOT_META)) == stableJson(step.after) &&
                    fresh.revision(profiles.owner, GROUP_META) == rev, CHANGED)
            }
            configure(profiles.owner, GROUP_META, value, rev)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (e: Exception) {
            // A dropped receipt is not proof of failure. Read once before undoing only confirmed,
            // unchanged, revision-bound patches. Never schedule a repair for reconnect.
            val actual = gateway.registry()
            if (actual.revision(profiles.owner, GROUP_META) != rev + 1 ||
                stableJson(actual.value(profiles.owner, GROUP_META)) != stableJson(value)) {
                rollback(done, mirror)
                if (steps.size > done.size && actual.revision(steps[done.size].profile, BOT_META) != steps[done.size].revision) {
                    refuse("A membership change couldn’t be verified. Refresh and check the Bots.")
                }
                throw e
            }
        }
        val check = GroupMirror(gateway.registry())
        requireGroup(check.profiles.revision(profiles.owner, GROUP_META) == rev + 1 &&
            stableJson(check.profiles.value(profiles.owner, GROUP_META)) == stableJson(value) &&
            steps.all { stableJson(check.profiles.value(it.profile, BOT_META)) == stableJson(it.after) }, UNCONFIRMED)
        if (next == null) {
            requireGroup(before != null && before.room.key !in check.records, UNCONFIRMED)
            return null
        }
        return check.records[next.room.key] ?: refuse(UNCONFIRMED)
    }

    /** Only a user-reviewed post or a verified member turn enters the mirror. A conflict
     * leaves the stable event ID recoverable. Never retry a prompt or a write in a loop. */
    suspend fun append(room: GroupRoom, entry: GroupEntry, requireRevision: Boolean): AppRecord {
        requireGroup(!room.hosted && entry.id.validKey(160), CHANGED)
        val mirror = GroupMirror(gateway.registry())
        val before = mirror.records[room.key] ?: refuse(CHANGED)
        requireGroup(before.room.identity == room.identity && !before.room.readOnly, CHANGED)
        val prior = before.entries.singleOrNull { it.key == entry.id }
        if (prior != null) {
            requireGroup(prior.author == entry.author && prior.member == entry.member && prior.threadKey == entry.threadKey &&
                (prior.text == entry.text || prior.truncated && prior.text == entry.text.compact(1200)), CHANGED)
            return before
        }
        if (requireRevision) verifySameRoom(room, before.room)
        val timed = entry.copy(at = maxOf((before.entries.lastOrNull()?.at ?: 0L) + 1L, entry.at))
        val next = before.copy(entries = (before.entries + timed).retained())
        val saved = change(mirror, before, next) ?: refuse(UNCONFIRMED)
        requireGroup(saved.entries.any { it.id == entry.id }, UNCONFIRMED)
        return saved.copy(entries = next.entries.mergedWith(saved.entries))
    }
}
