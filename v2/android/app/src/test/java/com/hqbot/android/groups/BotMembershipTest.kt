package com.hqbot.android.groups

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class BotMembershipTest {
    @Test fun hostedAdditionAndRemovalChangeOnlyTheSelectedBot() = runBlocking<Unit> {
        val f = GroupFixture()
        suspend fun change(add: Boolean) {
            val index = f.repo.index()
            val row = memberships(index, "default").single { it.room.id == "gallery" }
            assertEquals(add, row.adding)
            val view = f.open("gallery")
            val roster = row.updated(index, view)
            // Roster construction refreshes local search aliases. Only the seat's
            // binding and hosted fields identify the participant on this gateway.
            fun retained(seats: List<Seat>) = seats.filter { it.profile != "default" }
                .map { it.binding to it.hostedJson().toString() }
            assertEquals(retained(view.room.members), retained(roster))
            f.gateway.changing { f.hosted.updateMembers(view, roster) }
            assertEquals(add, f.open("gallery").room.members.any { it.profile == "default" })
        }
        change(true)
        change(false)
        assertEquals(listOf("groups.members.update", "groups.members.update"), f.writes.map { it.method })
    }

    @Test fun appMembershipDoesNotStartAnyConversation() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        val request = memberships(index, "herald").single { !it.room.hosted }
        val view = GroupDriver(f.repo, f.journal()).load(request.room)
        val roster = request.updated(index, view)
        val room = f.gateway.changing { f.repo.editApp(view, picked = roster) }
        assertEquals(listOf("ivy", "ink", "herald"), room?.members?.map { it.profile })
        assertTrue(f.writes.all { it.method == "profiles.configure" })
    }

    @Test fun aRenamedGroupOrReplacedBotInvalidatesTheReview() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        val row = memberships(index, "default").single { it.room.id == "gallery" }
        val view = f.open("gallery")
        refused(CHANGED) { row.updated(index, view.copy(room = view.room.copy(name = "New"))) }
        refused(CHANGED) { row.updated(index, view.copy(room = view.room.copy(revision = 33))) }
        refused(CHANGED) { row.updated(index.copy(bots = index.bots.map { it.copy(binding = "other") }), view) }
        refused(CHANGED) { row.updated(index.copy(rooms = index.rooms + row.room), view) }
        refused(CHANGED) { row.copy(adding = false).updated(index, view) }
        assertTrue(memberships(index, "vanished").isEmpty())
        f.expectNoWrites()
    }

    @Test fun boundsBusyWorkAndLeadProtectTheRoom() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        val pair = memberships(index, "ivy").single { it.room.id == "gallery" }
        assertFalse(pair.adding)
        assertNotNull(pair.restriction(true))
        val row = memberships(index, "default").single { it.room.id == "launch" }
        val view = f.open("launch")
        refused { row.updated(index, view.copy(working = true)) }
        refused { row.updated(index, view.copy(unknownRequests = true)) }
        refused { row.updated(index, view.copy(historyComplete = false)) }
        refused { row.updated(index, view.copy(context = view.context.copy(routing = "lead", lead = "default"))) }
        val full = row.copy(adding = true, room = row.room.copy(members = rosterFor(
            listOf("ivy", "research", "jasper", "atlas", "ink", "wren"), index.bots)))
        assertNotNull(full.restriction(true))
        assertNotNull(row.copy(room = row.room.copy(readOnly = true)).restriction(true))
        f.expectNoWrites()
    }
}
