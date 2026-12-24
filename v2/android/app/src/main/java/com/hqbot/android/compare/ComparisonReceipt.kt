package com.hqbot.android.compare

/**
 * An admitted turn retains only the public words and a typed answer. The original listing
 * URL, protocol instructions and approval reference don't belong in the transcript cache.
 */
internal data class ComparisonReceipt(val reply: ComparisonReply, val label: String)

internal fun Proposal.presentation(action: ComparisonAction): ComparisonReceipt? =
    if (ask == Ask.FOLLOW_UP) {
        if (action == this.action()) ComparisonReceipt(ComparisonReply(null, null), action.message) else null
    } else comparisonReceipt(action.message)

internal fun comparisonReceipt(text: String): ComparisonReceipt? {
    if (!isComparisonDecision(text)) return null
    val reply = comparisonReply("user", text) ?: return null
    val line = text.trimStart().substringAfter('\n', "").substringBefore('\n').take(1024)
    fun label(prefix: String, value: String): String =
        comparisonText(value, 72).takeIf(String::isNotBlank)?.let { "$prefix: $it" } ?: prefix
    fun between(start: String, end: String): String {
        if (!line.startsWith(start)) return ""
        return line.removePrefix(start).substringBeforeLast(end, "").trim()
    }
    val words = when (reply.ask) {
        Ask.PURCHASE -> label("Buy", between("Buy this for me: ", " from "))
        Ask.STOCK -> label("Notify me", between("Tell me when this is back in stock: ", " at "))
        Ask.PRICE -> label("Notify me of a price drop", line.substringAfter(": ", "").substringBeforeLast(" at ", ""))
        Ask.BOOK, Ask.FARE, Ask.RATE -> label(if (reply.ask == Ask.BOOK) "Book" else "Watch price",
            line.substringAfter(": ", "").trim(' ', '.'))
        Ask.CANCEL -> "Cancel order"
        Ask.ORDER -> {
            val service = listOf("Link", "PayPal").singleOrNull { line.startsWith("Approve this order in $it: ") }
            val amount = line.substringAfterLast(", total ", "").substringBefore(". ").takeIf {
                it.matches(Regex("""[\p{Sc}A-Z]{1,4}[\p{Z} ]?[0-9][0-9,.]{0,23}"""))
            }.orEmpty()
            if (service != null) joined("Approve in $service", amount) else "Pay $amount".trimEnd()
        }
        else -> return null
    }
    return ComparisonReceipt(reply, words)
}

internal fun String.comparisonReceiptLabel(): String = comparisonReceipt(this)?.label ?: this
