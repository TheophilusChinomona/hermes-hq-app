package com.hqbot.android.device

import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

/** Fictional and deterministic. No system clock, contacts, Android permissions, files or apps. */
internal object DeviceSamples {
    val clock: Clock = Clock.fixed(Instant.parse("2032-06-14T13:20:00Z"), ZoneOffset.UTC)

    class Person(val name: String, private val number: String, private val email: String) {
        fun value(field: ContactField): String = if (field == ContactField.PHONE) number else email
    }

    val people = listOf(
        Person("Marin Vale", "+1 202-555-0148", "marin@example.test"),
        Person("River Finch", "+1 202-555-0164", "river@example.test"),
        Person("Jules Pine", "+1 202-555-0187", "jules@example.test"),
    )

    fun area(): AreaSnapshot = checkNotNull(AreaSnapshot.fromFix(37.782, -122.419, 0, clock.instant()))

    fun schedule(): ScheduleForm = ScheduleForm.initial(clock).copy(
        title = "Community garden workshop", place = "Juniper Hall",
    )

    fun message(kind: MessageKind): MessageForm {
        val email = kind == MessageKind.EMAIL
        return MessageForm(
            kind = kind,
            recipient = people.first().value(if (email) ContactField.EMAIL else ContactField.PHONE),
            subject = if (email) "Garden workshop" else "",
            body = "Would you like to join the workshop at Juniper Hall?",
        )
    }
}
