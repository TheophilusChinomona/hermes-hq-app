package com.hqbot.android.profilebackup

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

internal class Snapshot(
    val portable: PortableSettings,
    val revision: ByteArray,
    val expected: ByteArray = revision,
)

internal fun snapshot(
    record: JSONObject,
    profile: String,
    writing: Boolean,
    defaults: Boolean,
    patch: JSONObject? = null,
): Snapshot {
    val failure = if (defaults) Problem.DefaultsRead else Problem.GatewayRead
    if (record.length() == 0 || record.has("ok") && record.opt("ok") != true ||
        record.has("partial") && record.opt("partial") != false ||
        !record.isNull("error") || !record.isNull("detail") || !record.isNull("errors") ||
        record.has("config") || record.has("format") || record.has("preferences")) fail(failure)
    if (record.keys().asSequence().all { it in setOf("ok", "profile", "partial", "read_only", "readOnly", "message") }) {
        fail(failure)
    }
    if (record.has("profile") && record.opt("profile") != profile) fail(Problem.WrongBot)
    if (writing && listOf("readOnly", "read_only").any { record.has(it) && record.opt(it) != false }) {
        fail(Problem.ReadOnly)
    }
    val revision = Revision(failure).of(record)
    val safe = projectSettings(record)
    val expected = if (patch == null) revision else Revision(failure).of(record, patch)
    return Snapshot(safe, revision, expected)
}

// A short-lived equality check like Electron's backupRecords.fingerprint. Stream
// type-tagged, length-delimited values in stable key order. No raw config, serialized
// dump or digest goes to a screen, document, log, saved state or PUT. The overlay
// computes the expected deep merge without editing the original gateway object.
private class Revision(private val failure: Problem) {
    private val digest = MessageDigest.getInstance("SHA-256")
    private var nodes = 0
    private var remaining = MAX_FILE_BYTES

    fun of(record: JSONObject, overlay: JSONObject? = null): ByteArray {
        visit(record, 0, overlay)
        return digest.digest()
    }

    private fun count(n: Int) {
        digest.update((n ushr 24).toByte())
        digest.update((n ushr 16).toByte())
        digest.update((n ushr 8).toByte())
        digest.update(n.toByte())
    }

    private fun scalar(tag: Char, text: String) {
        if (text.length > remaining) fail(failure)
        val bytes = text.toByteArray(Charsets.UTF_8)
        remaining -= bytes.size
        if (remaining < 0) fail(failure)
        digest.update(tag.code.toByte())
        count(bytes.size)
        digest.update(bytes)
    }

    private fun visit(value: Any?, depth: Int, overlay: JSONObject? = null) {
        if (++nodes > MAX_NODES || depth > MAX_DEPTH) fail(failure)
        when {
            value === JSONObject.NULL -> digest.update('0'.code.toByte())
            value is JSONObject -> {
                if (value.length() > MAX_NODES - nodes) fail(failure)
                digest.update('{'.code.toByte())
                count(value.length())
                val keys = value.keys().asSequence().toList()
                if (!keys.all(::validKey)) fail(failure)
                for (key in keys.sorted()) {
                    scalar('k', key)
                    val change = overlay?.opt(key)
                    if (change is JSONObject) visit(value.opt(key), depth + 1, change)
                    else visit(change ?: value.opt(key), depth + 1)
                }
            }
            value is JSONArray -> {
                if (value.length() > MAX_NODES - nodes) fail(failure)
                digest.update('['.code.toByte())
                count(value.length())
                for (i in 0 until value.length()) visit(value.opt(i), depth + 1)
            }
            value is Boolean -> digest.update((if (value) 't' else 'f').code.toByte())
            value is String -> scalar('s', value)
            value is Number -> {
                val number = value.toString().takeIf { it.length <= 96 }?.toBigDecimalOrNull() ?: fail(failure)
                if (!number.toDouble().isFinite() || number.scale() !in -320..320) fail(failure)
                scalar('n', number.stripTrailingZeros().toString())
            }
            else -> fail(failure)
        }
    }
}
