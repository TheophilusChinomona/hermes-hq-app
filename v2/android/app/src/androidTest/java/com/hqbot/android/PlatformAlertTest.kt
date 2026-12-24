package com.hqbot.android

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.hqbot.android.work.PlanSnapshot
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Exercise Android's real channels and alarm identities, using only a throwaway vault namespace.
 * Permission is set by the disposable test device, never changed on the user's device by a test. */
@RunWith(AndroidJUnit4::class)
class PlatformAlertTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val owner = "fixture-" + id()
    private val vault = Vault(context)
    private val reminders = TaskReminders(context, vault)
    private val prefs = obj("notifications" to true, "notify-task" to true)
    private val reminderKey = "$owner/task-reminders"

    @Before fun start() {
        assumeTrue(manager.areNotificationsEnabled())
        vault.write("$owner/prefs", prefs)
    }

    @After fun finish() {
        reminders.remove(owner)
        for (entry in manager.activeNotifications.filter { it.tag == owner }) manager.cancel(owner, entry.id)
        vault.removeAccount(owner)
    }

    private fun posted(present: Boolean): Notification? {
        val until = SystemClock.elapsedRealtime() + 4500L
        do {
            val entries = manager.activeNotifications.filter { it.tag == owner }
            if (present && entries.size == 1) return entries.single().notification
            if (!present && entries.isEmpty()) return null
            SystemClock.sleep(60)
        } while (SystemClock.elapsedRealtime() < until)
        throw AssertionError("Expected notification present = $present")
    }

    private fun plan(due: Long, done: Boolean = false) = PlanSnapshot(obj("tasks" to JSONArray().put(
        obj("id" to "studio-task", "title" to "Fictional studio name", "due" to due.toString(),
            "who" to "me", "status" to if (done) "done" else "open"))))

    private fun pending(batch: ReminderBatch): PendingIntent? {
        val data = Uri.parse("hq-local://deadline/" + batch.ticket)
        val intent = Intent(context, TaskReminderReceiver::class.java)
            .setAction("com.hqbot.android.CHECK_TASKS").setData(data)
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
    }

    @Test fun reschedulingRevokesThePriorTicketAndOptingOutRetiresTheReplacement() {
        val future = timeNow() + 3600000L
        assertEquals(future, reminders.sync(owner, plan(future)))
        val first = checkNotNull(ReminderBatch.restore(vault.read(reminderKey)))
        assertNotNull(pending(first))
        assertFalse(vault.read(reminderKey).toString().contains("Fictional studio name"))
        reminders.sync(owner, plan(future))
        assertEquals(first, ReminderBatch.restore(vault.read(reminderKey)))
        val revised = future + 300000L
        reminders.sync(owner, plan(revised))
        val second = checkNotNull(ReminderBatch.restore(vault.read(reminderKey)))
        assertNotEquals(first.ticket, second.ticket)
        assertNull(pending(first))
        assertNotNull(pending(second))
        reminders.sync(owner, plan(future), first.ticket)
        assertEquals(second, ReminderBatch.restore(vault.read(reminderKey)))
        vault.write("$owner/prefs", prefs.put("notify-task", false))
        assertNull(reminders.sync(owner, plan(revised)))
        assertNull(vault.read(reminderKey))
        assertNull(pending(second))
        posted(false)
    }

    @Test fun scheduledDeadlinePostsOnceAndCompletionWithdrawsTheNotification() {
        val due = timeNow() - 3000
        val task = TaskDeadline("studio-task", due.toString(), 0)
        val batch = ReminderBatch(listOf(task))
        vault.write(reminderKey, batch.json())
        reminders.sync(owner, plan(due), batch.ticket)
        val notification = checkNotNull(posted(true))
        assertEquals(AlertKind.TASK.channel, notification.channelId)
        assertEquals("HQ Bot", notification.extras.getString(Notification.EXTRA_TITLE))
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility)
        assertFalse(notification.publicVersion.extras.toString().contains("Fictional studio name"))
        assertNotNull(notification.contentIntent)
        assertNull(vault.read(reminderKey))
        val alert = AlertTarget.list(vault.read("$owner/alerts"), owner, timeNow()).single()
        assertEquals("studio-task", alert.sid)
        assertEquals(due.toString(), alert.proof)
        reminders.sync(owner, plan(due))
        assertEquals(alert, AlertTarget.list(vault.read("$owner/alerts"), owner, timeNow()).single())
        reminders.sync(owner, plan(due, done = true))
        posted(false)
        assertNull(vault.takeAlert(listOf(owner), alert.token))
        vault.write(reminderKey, batch.json())
        reminders.sync(owner, plan(due), batch.ticket)
        assertTrue(AlertTarget.list(vault.read("$owner/alerts"), owner, timeNow()).isEmpty())
        posted(false)
    }

    @Test fun approvalHasOneAuthenticatedReviewActionAndNoRemoteAnswer() {
        val thread = ThreadRef("default", "gallery", "Private title", preview = "Private command")
        val alert = checkNotNull(vault.claimAlert(owner, thread, AlertSignal(AlertKind.APPROVAL, id(), "request", "proof")))
        showAlert(context, thread, alert, previews = true)
        val notification = checkNotNull(posted(true))
        val action = notification.actions.single()
        assertEquals("Review approval", action.title.toString())
        assertEquals(notification.contentIntent, action.actionIntent)
        assertNull(action.remoteInputs)
        if (Build.VERSION.SDK_INT >= 31) {
            assertTrue(action.isAuthenticationRequired)
            assertTrue(action.actionIntent.isImmutable)
        }
        assertFalse(notification.extras.toString().contains("Private command"))
        assertFalse(notification.publicVersion.extras.toString().contains("Private"))
    }
}
