package com.hqbot.android

import android.content.Context
import android.text.Spanned
import android.text.style.URLSpan
import android.view.MotionEvent
import android.widget.TextView

/** LinkMovementMethod consumes gestures even between links. Let TextView arbitrate
 * scrolling, clicks and long presses, and resolve only the link at the touched glyph.
 * Holding a link opens message actions and never follows the link on release. */
internal class ReplyTextView(context: Context) : TextView(context) {
    private var pending: String? = null
    var menu: () -> Unit = {}
    var review: (String) -> Unit = {}

    init {
        setOnLongClickListener { pending = null; menu(); true }
        setOnClickListener {
            val address = pending
            pending = null
            if (address == null) menu() else review(address)
        }
    }

    override fun performClick(): Boolean = super.performClick()

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> pending = linkAt(event.x, event.y)
            MotionEvent.ACTION_UP -> if (pending != linkAt(event.x, event.y)) pending = null
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> pending = null
        }
        return super.onTouchEvent(event)
    }

    private fun linkAt(x: Float, y: Float): String? {
        val content = text as? Spanned ?: return null
        val layout = layout ?: return null
        val row = (y - totalPaddingTop + scrollY).toInt()
        val column = x - totalPaddingLeft + scrollX
        if (row !in 0 until layout.height) return null
        val line = layout.getLineForVertical(row)
        if (column < layout.getLineLeft(line) || column >= layout.getLineRight(line)) return null
        val offset = layout.getOffsetForHorizontal(line, column)
        return content.getSpans(offset, offset, URLSpan::class.java).singleOrNull()?.url
    }
}
