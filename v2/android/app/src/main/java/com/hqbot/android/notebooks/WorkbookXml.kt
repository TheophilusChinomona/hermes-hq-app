package com.hqbot.android.notebooks

import java.io.StringReader
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.helpers.DefaultHandler

private const val MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
private const val STRICT_MAIN = "http://purl.oclc.org/ooxml/spreadsheetml/main"
private const val PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships"
private const val STRICT_PACKAGE = "http://purl.oclc.org/ooxml/package/relationships"
internal const val OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
internal const val STRICT_OFFICE = "http://purl.oclc.org/ooxml/officeDocument/relationships"

internal fun Attributes.attr(key: String): String? = getValue("", key)

/**
 * SAX support differs between Android and the JDK. Before invoking either parser, require
 * strict UTF-8 text with no markup declarations (including DTDs) or processing instructions
 * other than the XML declaration. The reader has no URL, base URI or external resolver.
 */
internal abstract class WorkbookXml(private val root: String) : DefaultHandler() {
    private val stack = ArrayList<String>()
    private var namespace = ""
    private var nodes = 0
    private lateinit var checkpoint: () -> Unit

    fun parse(source: String, check: () -> Unit) {
        checkpoint = check
        require('\u0000' !in source && "<!" !in source)
        val declaration = source.startsWith("<?xml") && source.getOrNull(5)?.isWhitespace() == true
        require(source.indexOf("<?", if (declaration) 5 else 0) < 0)
        if (declaration) {
            val end = source.indexOf("?>")
            require(end in 6..256)
            val encoding = Regex("""(?i)encoding\s*=\s*['"]([^'"]+)['"]""").find(source.substring(0, end))
            require(encoding == null || encoding.groupValues[1].equals("UTF-8", true))
        }
        val factory = SAXParserFactory.newInstance().apply {
            isNamespaceAware = true
            isValidating = false
        }
        val reader = factory.newSAXParser().xmlReader
        // The lexical check above is mandatory even where these optional switches exist.
        fun feature(name: String, value: Boolean) {
            try { reader.setFeature(name, value) } catch (_: SAXException) { /* Not supported by every reader. */ }
        }
        feature("http://apache.org/xml/features/disallow-doctype-decl", true)
        feature("http://xml.org/sax/features/external-general-entities", false)
        feature("http://xml.org/sax/features/external-parameter-entities", false)
        feature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false)
        feature("http://apache.org/xml/features/xinclude", false)
        reader.entityResolver = this
        reader.errorHandler = this
        reader.contentHandler = this
        reader.parse(InputSource(StringReader(source)))
        require(nodes > 0 && stack.isEmpty())
    }

    final override fun resolveEntity(publicId: String?, systemId: String?): InputSource =
        throw SAXException("External references are disabled.")

    final override fun processingInstruction(target: String?, data: String?) {
        throw SAXException("Processing instructions are disabled.")
    }

    final override fun startElement(uri: String, localName: String, qName: String, attributes: Attributes) {
        if (++nodes % 256 == 0) checkpoint()
        withinLimit(nodes <= 300_000 && stack.size < 40 && localName.length <= 128 && attributes.length <= 96)
        for (i in 0 until attributes.length) {
            withinLimit(attributes.getLocalName(i).length <= 128 && attributes.getValue(i).length <= 4_096)
        }
        require(uri != "http://www.w3.org/2001/XInclude")
        if (stack.isEmpty()) {
            require(root == localName)
            require(uri.isEmpty() || if (root == "Relationships") uri == PACKAGE || uri == STRICT_PACKAGE
                else uri == MAIN || uri == STRICT_MAIN)
            namespace = uri
        }
        val tag = if (uri == namespace) localName else ""
        stack.add(tag)
        begin(tag, attributes)
    }

    final override fun endElement(uri: String, localName: String, qName: String) {
        end(stack.last())
        stack.removeAt(stack.lastIndex)
    }

    protected fun at(vararg tags: String): Boolean =
        stack.size == tags.size + 1 && tags.indices.all { stack[it + 1] == tags[it] }

    protected open fun begin(tag: String, attrs: Attributes) = Unit
    protected open fun end(tag: String) = Unit
}

internal class StringTable : WorkbookXml("sst") {
    val values = ArrayList<Cell>()
    private val text = StringBuilder()
    private var total = 0
    private var active = false

    override fun begin(tag: String, attrs: Attributes) {
        if (tag == "si" && at("si")) text.setLength(0)
        active = tag == "t" && (at("si", "t") || at("si", "r", "t"))
    }

    override fun characters(ch: CharArray, start: Int, length: Int) {
        if (!active) return
        total += length
        withinLimit(text.length + length <= MAX_CELL_CHARS && total <= 2_000_000)
        text.append(ch, start, length)
    }

    override fun end(tag: String) {
        active = false
        if (tag == "si" && at("si")) {
            withinLimit(values.size < 50_000)
            values.add(textCell(text.toString()))
        }
    }
}
