package com.hqbot.android.device

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/** Only these names belong in local preferences. No approval, selection or draft is a setting. */
enum class DeviceFeature(val key: String) {
    CONTACTS("contacts"),
    CALENDAR("calendar"),
    AGENDA("agenda"),
    LOCATION("location"),
    MESSAGES("messages"),
    CLOCK("clock"),
    MOVEMENT("movement"),
    MUSIC("music"),
}

/** Immutable so a failed host save cannot leave an unacknowledged opt-in on screen. */
internal class DeviceChoices(
    initial: Set<DeviceFeature>,
    private val examples: Set<DeviceFeature> = emptySet(),
) {
    private val saved = initial.toSet()

    fun enabled(feature: DeviceFeature, demo: Boolean): Boolean =
        feature in (if (demo) examples else saved)

    fun changing(
        feature: DeviceFeature,
        allow: Boolean,
        demo: Boolean,
        save: (Set<DeviceFeature>) -> Unit,
    ): DeviceChoices {
        val current = if (demo) examples else saved
        if (allow == (feature in current)) return this
        val next = if (allow) current + feature else current - feature
        if (demo) return DeviceChoices(saved, next)
        save(next.toSet())
        return DeviceChoices(next, examples)
    }
}

/** The string shown in review is the entire string offered to the chat host. */
internal sealed interface DeviceDraft {
    val text: String
}

/** Contact and location previews are deliberately ineligible for Android editor intents. */
internal sealed interface AppDraft : DeviceDraft

internal sealed interface DraftCheck {
    data class Ready(val draft: DeviceDraft) : DraftCheck
    data class Invalid(val reason: String) : DraftCheck
}

/** Reject hidden line breaks, control and directional overrides instead of silently rewriting them. */
internal fun String.reviewable(limit: Int, multiline: Boolean = false): Boolean =
    length <= limit && none {
        (it.isISOControl() && !(multiline && it == '\n')) ||
            it == '\u2028' || it == '\u2029' || it in '\u202A'..'\u202E' || it in '\u2066'..'\u2069'
    }

internal enum class ContactField(val label: String, val path: String) {
    PHONE("Phone number", "phones"),
    EMAIL("Email address", "emails");

    // ACTION_PICK normally returns data/<id>. Accept a typed row too, never a directory,
    // a different provider, a cross-profile URI or a redirect through a query parameter.
    fun accepts(uri: String): Boolean {
        val root = "content://com.android.contacts/data/"
        if (!uri.startsWith(root)) return false
        val id = uri.substring(root.length).removePrefix("$path/")
        return id.length in 1..19 && id.first() in '1'..'9' &&
            id.all { it in '0'..'9' } && id.toLongOrNull() != null
    }
}

private fun String.singleEmail(): Boolean {
    if (length !in 3..254 || count { it == '@' } != 1) return false
    val address = substringBefore('@')
    val domain = substringAfter('@')
    return address.isNotEmpty() && address.all { it.isLetterOrDigit() || it in "._+-'" } &&
        domain.isNotEmpty() && domain.all { it.isLetterOrDigit() || it in ".-" } &&
        !startsWith('.') && !address.endsWith('.') && !domain.startsWith('.') &&
        !endsWith('.') && ".." !in this
}

internal class ContactDetail private constructor(override val text: String) : DeviceDraft {
    companion object {
        fun selected(field: ContactField, value: String?, name: String? = null): ContactDetail? {
            if (value == null || !value.reviewable(254)) return null
            val detail = value.trim()
            val usable = when (field) {
                ContactField.PHONE -> detail.length <= 64 && detail.any(Char::isDigit) &&
                    detail.all { it.isDigit() || it.isWhitespace() || it in "+().-/x*#," }
                ContactField.EMAIL -> detail.singleEmail()
            }
            if (!usable) return null
            val heading = name?.takeIf { it.isNotBlank() && it.reviewable(120) }
                ?.let { "${field.label} for ${it.trim()}" } ?: field.label
            return ContactDetail("$heading\n$detail")
        }
    }
}

internal const val MAX_FIX_AGE_MILLIS = 120_000L

/** Immediately reduce a fix to tenths of a degree. No raw coordinates or provider metadata survive. */
internal class AreaSnapshot private constructor(override val text: String) : DeviceDraft {
    companion object {
        fun fromFix(
            latitude: Double,
            longitude: Double,
            ageMillis: Long,
            captured: Instant,
        ): AreaSnapshot? {
            if (latitude !in -90.0..90.0 || longitude !in -180.0..180.0 ||
                ageMillis !in 0L..MAX_FIX_AGE_MILLIS
            ) return null
            val north = coordinate(latitude, "N", "S")
            val east = coordinate(longitude, "E", "W")
            val stamp = DateTimeFormatter.ofPattern("d MMM uuuu, HH:mm 'UTC'", Locale.US)
                .withZone(ZoneOffset.UTC).format(captured)
            return AreaSnapshot("Approximate location\n$north, $east\nObserved $stamp")
        }

        private fun coordinate(value: Double, positive: String, negative: String): String {
            val tenths = (abs(value) * 10).roundToInt()
            val direction = if (value < 0 && tenths > 0) negative else positive
            return "${tenths / 10}.${tenths % 10}° $direction"
        }
    }
}

internal enum class MessageKind(val label: String) { EMAIL("Email"), SMS("Text message") }

internal data class MessageForm(
    val kind: MessageKind = MessageKind.EMAIL,
    val recipient: String = "",
    val subject: String = "",
    val body: String = "",
) {
    fun review(): DraftCheck {
        val to = recipient.trim()
        if (!recipient.reviewable(254)) return DraftCheck.Invalid("Use one recipient on a single line.")
        val address = when (kind) {
            MessageKind.EMAIL -> {
                if (!to.singleEmail()) return DraftCheck.Invalid("Enter one email address.")
                if (!subject.reviewable(200)) return DraftCheck.Invalid("Keep the subject on one line within 200 characters.")
                to
            }
            MessageKind.SMS -> {
                val number = to.filterNot { it in " ()-." }
                val digits = number.removePrefix("+")
                if (digits.length !in 3..15 || !digits.all { it in '0'..'9' }) {
                    return DraftCheck.Invalid("Enter one phone number, including the country code if needed.")
                }
                number
            }
        }
        if (body.isBlank()) return DraftCheck.Invalid("Write a message to review.")
        if (!body.reviewable(2_000, multiline = true)) {
            return DraftCheck.Invalid("Use plain text up to 2,000 characters.")
        }
        val subjectLine = if (kind == MessageKind.EMAIL) subject.trim() else ""
        return DraftCheck.Ready(MessageDraft(kind, address, subjectLine, body.trim()))
    }
}

internal class MessageDraft(
    val kind: MessageKind,
    val recipient: String,
    val subject: String,
    val body: String,
) : AppDraft {
    override val text = buildString {
        append("${kind.label} to $recipient\n")
        if (subject.isNotEmpty()) append("Subject · $subject\n")
        append("\n$body")
    }
}
