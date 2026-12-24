package com.hqbot.android.work

import android.view.KeyCharacterMap
import android.view.KeyEvent
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import org.json.JSONObject

/** Feedback changes the revision and comment count. It must not silently authorize
 * interrupting the next worker, even when both runs belong to the same Bot. */
internal fun restartTarget(before: JSONObject, after: JSONObject, text: String): JSONObject? {
    val old = before.optJSONObject("task") ?: return null
    val now = after.optJSONObject("task") ?: return null
    if (before.readOnly() || after.readOnly() || old.readOnly() || now.readOnly() ||
        old.id.isBlank() || old.status != "running" || now.status != "running" || text.isBlank()) return null
    val adjusted = old.copyJson()
    for (key in listOf("updated_at", "rev", "comment_count")) {
        if (now.has(key)) adjusted.put(key, now.opt(key)) else adjusted.remove(key)
    }
    if (!cardUnchanged(adjusted, now)) return null
    val previous = before.rows("comments")
    val comments = after.rows("comments")
    if (comments.size != previous.size + 1 || now.optInt("comment_count", comments.size) != comments.size) return null
    val prior = previous.associateBy { it.id }
    if (prior.size != previous.size || prior.containsKey("") || comments.map { it.id }.distinct().size != comments.size) return null
    val added = comments.singleOrNull { it.id !in prior } ?: return null
    if (added.id.isEmpty() || added.str("author") != "desktop" || added.str("body") != text.trim()) return null
    if (comments.any { it !== added && !sameValue(it, prior[it.id]) }) return null
    return now
}

internal enum class CommentKey { Pass, Newline, Consume, Post }

internal fun commentKey(hardware: Boolean, shift: Boolean, option: Boolean, composing: Boolean,
    repeating: Boolean, canPost: Boolean): CommentKey = when {
    !hardware || composing -> CommentKey.Pass
    shift || option -> CommentKey.Newline
    repeating || !canPost -> CommentKey.Consume
    else -> CommentKey.Post
}

@Composable
internal fun BoardCommentField(draft: String, update: (String) -> Unit, canPost: Boolean, post: () -> Unit) {
    var field by remember { mutableStateOf(TextFieldValue(draft, TextRange(draft.length))) }
    val value = if (field.text == draft) field else TextFieldValue(draft, TextRange(draft.length))
    fun change(next: TextFieldValue) {
        field = next
        update(next.text)
    }
    OutlinedTextField(value, ::change, Modifier.fillMaxWidth().onPreviewKeyEvent { event ->
        val key = event.nativeKeyEvent
        if (key.action != KeyEvent.ACTION_DOWN || key.keyCode !in listOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER))
            return@onPreviewKeyEvent false
        val physical = key.deviceId != KeyCharacterMap.VIRTUAL_KEYBOARD && key.flags and KeyEvent.FLAG_SOFT_KEYBOARD == 0
        when (commentKey(physical, key.isShiftPressed, key.isAltPressed, value.composition != null, key.repeatCount > 0, canPost)) {
            CommentKey.Pass -> return@onPreviewKeyEvent false
            CommentKey.Newline -> {
                val start = value.selection.min
                change(TextFieldValue(value.text.replaceRange(start, value.selection.max, "\n"), TextRange(start + 1)))
            }
            CommentKey.Consume -> Unit
            CommentKey.Post -> post()
        }
        true
    }, label = { Text("Comment") }, minLines = 2, maxLines = 12)
}
