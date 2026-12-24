package com.hqbot.android.device

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class DevicePrivacyTest {
    @Test fun planningACalendarEventNeverGrantsAccessToExistingEvents() {
        val existing = DeviceChoices(setOf(DeviceFeature.CALENDAR))
        assertFalse(existing.enabled(DeviceFeature.AGENDA, false))
        val reading = existing.changing(DeviceFeature.AGENDA, true, false) {
            assertEquals(setOf(DeviceFeature.CALENDAR, DeviceFeature.AGENDA), it)
        }
        val off = reading.changing(DeviceFeature.AGENDA, false, false) {
            assertEquals(setOf(DeviceFeature.CALENDAR), it)
        }
        assertFalse(off.enabled(DeviceFeature.AGENDA, false))
        assertTrue(off.enabled(DeviceFeature.CALENDAR, false))
    }

    @Test fun toolsDefaultToOffAndOnlyTheRequestedFeatureChanges() {
        val off = DeviceChoices(emptySet())
        val writes = mutableListOf<Set<DeviceFeature>>()
        DeviceFeature.entries.forEach {
            assertFalse(off.enabled(it, false))
            assertFalse(off.enabled(it, true))
        }
        val feature = DeviceFeature.LOCATION
        val one = off.changing(feature, true, false) { writes.add(it) }
        assertFalse(off.enabled(feature, false))
        assertTrue(one.enabled(feature, false))
        assertFalse(one.enabled(feature, true))
        assertFalse(one.enabled(DeviceFeature.CONTACTS, false))
        assertSame(one, one.changing(feature, true, false) { error("Duplicate save") })
        val revoked = one.changing(feature, false, false) { writes.add(it) }
        assertFalse(revoked.enabled(feature, false))
        assertEquals(listOf(setOf(feature), emptySet<DeviceFeature>()), writes)
    }

    @Test fun demoNeverInheritsOrPersistsLiveChoices() {
        val allowed = mutableSetOf(DeviceFeature.CALENDAR)
        val state = DeviceChoices(allowed)
        allowed.clear()
        assertTrue(state.enabled(DeviceFeature.CALENDAR, false))
        assertFalse(state.enabled(DeviceFeature.CALENDAR, true))
        val example = state.changing(DeviceFeature.CONTACTS, true, true) { error("Demo touched storage") }
        assertTrue(example.enabled(DeviceFeature.CONTACTS, true))
        assertFalse(example.enabled(DeviceFeature.CONTACTS, false))
        val changed = example.changing(DeviceFeature.MESSAGES, true, false) {
            assertEquals(setOf(DeviceFeature.CALENDAR, DeviceFeature.MESSAGES), it)
        }
        assertTrue(changed.enabled(DeviceFeature.CONTACTS, true))
        assertFalse(changed.enabled(DeviceFeature.MESSAGES, true))
    }

    @Test fun hostSaveFailureDoesNotGrantAccess() {
        val initial = DeviceChoices(emptySet())
        val result = runCatching {
            initial.changing(DeviceFeature.CONTACTS, true, false) { error("Fictional storage error") }
        }
        assertTrue(result.isFailure)
        assertFalse(initial.enabled(DeviceFeature.CONTACTS, false))
    }

    @Test fun pickerAcceptsOnlyASingleRowOfTheRequestedType() {
        val root = "content://com.android.contacts/data/"
        val phone = ContactField.PHONE
        val email = ContactField.EMAIL
        assertTrue(phone.accepts(root + "42"))
        assertTrue(email.accepts(root + "42"))
        assertTrue(phone.accepts(root + "phones/42"))
        assertTrue(email.accepts(root + "emails/42"))
        assertFalse(phone.accepts(root + "emails/42"))
        assertFalse(email.accepts(root + "phones/42"))
        listOf(
            "", "0", "-3", "4/5", "00042", "phones", "phones/", "phones/filter/3", "emails",
            "1?directory=7", "1#other", "42/../4", "42%2F7", "+42", "9223372036854775808",
        ).forEach { assertFalse(it, phone.accepts(root + it)) }
        listOf(
            "file:///data/42", "https://example.test/data/42", "content://com.android.contacts/contacts/42",
            "content://com.android.contacts.example.test/data/42", "content://10@com.android.contacts/data/42",
            "content://com.android.contacts/data",
        ).forEach { assertFalse(it, email.accepts(it)) }
    }

    @Test fun contactsOnlyExposeTheChosenDetailAndAnOptedInName() {
        val person = DeviceSamples.people.first()
        val email = person.value(ContactField.EMAIL)
        val phone = person.value(ContactField.PHONE)
        val privateName: DeviceDraft = checkNotNull(ContactDetail.selected(ContactField.EMAIL, email))
        assertEquals("Email address\n$email", privateName.text)
        assertFalse(privateName is AppDraft)
        val named = ContactDetail.selected(ContactField.PHONE, phone, person.name)
        assertEquals("Phone number for Marin Vale\n$phone", named?.text)
        assertFalse(named!!.text.contains(email))
        assertNull(ContactDetail.selected(ContactField.PHONE, email))
        assertNull(ContactDetail.selected(ContactField.EMAIL, phone))
        assertNull(ContactDetail.selected(ContactField.PHONE, null))
        assertNull(ContactDetail.selected(ContactField.PHONE, "$phone\nOther"))
        assertNull(ContactDetail.selected(ContactField.EMAIL, "$email\u202E"))
        assertEquals(privateName.text, ContactDetail.selected(ContactField.EMAIL, email, "Name\nOther")?.text)
    }

    @Test fun locationOutputIsRoundedTimeStampedAndNeverAnAppHandoff() {
        val area: DeviceDraft = DeviceSamples.area()
        assertEquals("Approximate location\n37.8° N, 122.4° W\nObserved 14 Jun 2032, 13:20 UTC", area.text)
        assertFalse(area is AppDraft)
        assertFalse(area.text.contains("37.782"))
        assertFalse(area.text.contains("122.419"))
        val south = AreaSnapshot.fromFix(-33.849, 151.209, 0, DeviceSamples.clock.instant())
        assertTrue(south!!.text.contains("33.8° S, 151.2° E"))
    }

    @Test fun staleFutureAndMalformedLocationsCannotReachReview() {
        val now = DeviceSamples.clock.instant()
        assertNotNull(AreaSnapshot.fromFix(90.0, -180.0, MAX_FIX_AGE_MILLIS, now))
        assertNull(AreaSnapshot.fromFix(0.0, 0.0, MAX_FIX_AGE_MILLIS + 1, now))
        assertNull(AreaSnapshot.fromFix(0.0, 0.0, -1, now))
        listOf(Double.NaN, Double.NEGATIVE_INFINITY, 91.0, -90.001).forEach {
            assertNull(AreaSnapshot.fromFix(it, 0.0, 0, now))
        }
        listOf(Double.NaN, Double.POSITIVE_INFINITY, 180.001, -181.0).forEach {
            assertNull(AreaSnapshot.fromFix(0.0, it, 0, now))
        }
    }

    @Test fun messagePreviewUsesOnlyTheNormalizedReviewedRecipientAndFields() {
        val sample = DeviceSamples.message(MessageKind.EMAIL).copy(body = "First line\nSecond line")
        val email = (sample.review() as DraftCheck.Ready).draft as MessageDraft
        assertEquals("Email to marin@example.test\nSubject · Garden workshop\n\nFirst line\nSecond line", email.text)
        val sms = DeviceSamples.message(MessageKind.SMS).copy(subject = "Omit this", body = "Example")
        val reviewed = (sms.review() as DraftCheck.Ready).draft as MessageDraft
        assertEquals("+12025550148", reviewed.recipient)
        assertEquals("", reviewed.subject)
        assertEquals("Text message to +12025550148\n\nExample", reviewed.text)
    }

    @Test fun unsafeRecipientsAndHiddenFieldsAreRejected() {
        val mail = DeviceSamples.message(MessageKind.EMAIL)
        val sms = DeviceSamples.message(MessageKind.SMS)
        listOf(
            "", "one@example.test,two@example.test", "a@example.test?cc=b@example.test",
            "a@example.test\r\nBcc", "mailto:a@example.test", "name\u202E@example.test",
        ).forEach { assertTrue(mail.copy(recipient = it).review() is DraftCheck.Invalid) }
        listOf("1", "+1;2025550125", "*123#", "++12025550156", "+1(202)abc", "1".repeat(16)).forEach {
            assertTrue(sms.copy(recipient = it).review() is DraftCheck.Invalid)
        }
        assertTrue(mail.copy(subject = "Example\nCc").review() is DraftCheck.Invalid)
        assertTrue(mail.copy(body = " ").review() is DraftCheck.Invalid)
        assertTrue(sms.copy(body = "A\u0000B").review() is DraftCheck.Invalid)
        assertTrue(sms.copy(body = "x".repeat(2_001)).review() is DraftCheck.Invalid)
    }
}
