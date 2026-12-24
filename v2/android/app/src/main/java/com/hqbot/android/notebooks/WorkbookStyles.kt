package com.hqbot.android.notebooks

import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import org.xml.sax.Attributes

/** Use the stored number for sorting. Only a small, known set of display conventions is
 * interpreted. No format supplied by a document is passed to a formatter as a pattern. */
internal class WorkbookStyles(private val from1904: Boolean) : WorkbookXml("styleSheet") {
    private val formats = mutableMapOf(
        1 to "0", 2 to "0.00", 3 to "#,##0", 4 to "#,##0.00",
        5 to "$#,##0", 6 to "$#,##0", 7 to "$#,##0.00", 8 to "$#,##0.00",
        9 to "0%", 10 to "0.00%", 14 to "m/d/yy", 15 to "d-mmm-yy", 16 to "d-mmm", 17 to "mmm-yy",
        18 to "h:mm", 19 to "h:mm:ss", 20 to "h:mm", 21 to "h:mm:ss", 22 to "m/d/yy h:mm"
    )
    private val styles = mutableListOf<Int>()
    private val cache = mutableMapOf<Int, (BigDecimal) -> String?>()

    override fun begin(tag: String, attrs: Attributes) {
        when {
            tag == "numFmt" && at("numFmts", "numFmt") -> {
                withinLimit(formats.size < 512)
                val code = attrs.attr("formatCode").orEmpty()
                if (code.length <= 255) formats[requireNotNull(attrs.attr("numFmtId")).toInt()] = code
            }
            tag == "xf" && at("cellXfs", "xf") -> {
                withinLimit(styles.size < 4_096)
                styles.add(attrs.attr("numFmtId")?.toInt() ?: 0)
            }
        }
    }

    fun display(raw: String, number: BigDecimal, index: Int): String {
        val id = styles.getOrNull(index) ?: return raw
        val format = formats[id] ?: return raw
        if (number.scale() !in -60..60) return raw
        val render = cache.getOrPut(id) { formatter(format) }
        return render(number) ?: raw
    }

    private fun formatter(format: String): (BigDecimal) -> String? {
        val primary = format.substringBefore(';')
        val shape = primary.replace(formatLiterals, "").lowercase()
        val time = 'h' in shape || 's' in shape
        val date = 'y' in shape || 'd' in shape || !time && 'm' in shape
        if (date || time) return { value -> dateValue(value, date, time, 's' in shape) }
        if (shape.none { it == '0' || it == '#' } || 'e' in shape || '/' in shape) return { null }
        val precision = Regex("""\.([0#]+)""").find(shape)?.groupValues?.get(1).orEmpty().take(15)
        val currency = primary.firstOrNull { it in "€¥£₹" }?.toString()
            ?: if ('$' in primary && "[$-" !in primary) "$" else ""
        val formatNumber = if ('%' in shape) NumberFormat.getPercentInstance() else NumberFormat.getNumberInstance()
        formatNumber.maximumFractionDigits = precision.length
        formatNumber.minimumFractionDigits = precision.count { it == '0' }
        formatNumber.isGroupingUsed = ',' in shape
        return { value -> currency + formatNumber.format(value) }
    }

    private fun dateValue(value: BigDecimal, date: Boolean, time: Boolean, seconds: Boolean): String? {
        val serial = value.toDouble()
        if (serial !in 0.0..2_958_465.99999) return null
        val day = serial.toLong()
        // Excel includes a fictitious leap day. Leave it as a serial instead of inventing a date.
        if (date && !from1904 && day == 60L) return null
        val epoch = if (from1904) LocalDate.of(1904, 1, 1)
            else LocalDate.of(1899, 12, if (day < 60) 31 else 30)
        val clock = Math.round((serial - day) * 86_400).coerceIn(0, 86_399)
        val stamp = LocalTime.ofSecondOfDay(clock).format(if (seconds) withSeconds else minutes)
        return listOfNotNull(if (date) epoch.plusDays(day).toString() else null, if (time) stamp else null).joinToString(" ")
    }

    private companion object {
        val formatLiterals = Regex("""["][^"]*["]|\\.|\[[^\]]*]|_.""")
        val minutes: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
        val withSeconds: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss")
    }
}
