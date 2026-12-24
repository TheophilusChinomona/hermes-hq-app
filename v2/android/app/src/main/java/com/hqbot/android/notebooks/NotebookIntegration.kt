package com.hqbot.android.notebooks

/**
 * Integration notes for the existing Library. No new destination, pin or file permission.
 *
 * 1. In the file panel retain the title and source controls. Choose [kind] using the actual
 *    file name, before the raster branch or the generic LazyColumn. Give the viewer the
 *    remaining bounded space in the panel. Keep the old viewer for unsupported types.
 *    Check [byteLimit] before and after obtaining the parent's authorized snapshot. Reject
 *    incomplete/truncated data. Key the panel by account, Bot, session, file and revision.
 * 2. For XLSX and delimited text use WorkbookViewer(name, bytes, onDraft). Reuse LocalSelection
 *    bytes or the parent's checked snapshot. Never feed XLSX to the text or bitmap decoder.
 *    For notes use LinkedNote(maskedText, route, onLink, onDraft). A route is a workspace-
 *    relative path with an optional "#" and heading. For a single picker grant or a chat
 *    attachment without a trusted folder use LocalNote(maskedText, name, onDraft). Keep
 *    general .txt previews unchanged. For a linked .txt target use LinkedNote directly.
 * 3. In onLink split once at '#'. The path is already decoded and relative to the ORIGINAL
 *    root. Check the same account, profile, session, source revision and root are still
 *    current. Resolve only an authorized, non-symlink regular entry in that workspace,
 *    checking ancestors and canonical containment. Never use a raw URI, a new root, another
 *    profile or a filename-only search. Refuse unavailable targets in place. Push a Library
 *    panel using the leaf title and pass the full route back as name. Limit the stack to 24.
 *    The panel's Back and SaveableStateProvider restore the previous note and scroll position.
 * 4. Leave the host finder unset for this body. Let focused controls consume Ctrl/Cmd+F
 *    and Escape first (put the host Escape fallback in onKeyEvent). Native
 *    Back closes a local layer before the panel. The viewers already handle search and copy.
 *    Keep the generic file-question action out of these bodies. On confirm, recheck the
 *    original writable chat and append only the reviewed text to its latest local draft.
 *    Preserve files, quotes and existing text. Decline stale targets. Never submit or upload.
 * 5. For the fictional demo append `+ NotebookFixtures.files().mapKeys { "$root/${it.key}" }`
 *    to the existing map inside Studio.files. From More
 *    → Files → Field guide.md tap Finish notes, then Back. Open Inventory.xlsx, select Costs,
 *    sort Unit price, filter by Oak and inspect B3. Exercise the same panels via the Files
 *    pin and search. Review in both themes, enlarged text, reduced motion and hardware keys.
 *
 * Both phone and tablet use three taps from More → Files → file, two from a Files pin, or
 * one from a visible attachment once routed here. A linked heading takes one more tap and
 * Back one. Sheet picker → sheet takes two, a sort one, Filter rows one plus typing and
 * cell → Copy cell two. Review excerpt → Add to draft takes two after opening a cell or note.
 *
 * Preview limits are 8,000,000 bytes packed, 8,000,000 per part and 20,000,000 total for
 * XLSX (512 entries, 32 sheets). CSV, TSV and notes accept 2 MiB. Tables preview at most
 * 1,000 body rows, 80 columns and 40,000 body cells per sheet. Copies stop at 100,000
 * characters and drafts at 2,000. No macros, password-protected archives or recalculation.
 */
enum class NotebookIntegration(val byteLimit: Int) {
    WORKBOOK(WORKBOOK_BYTE_LIMIT),
    DELIMITED(DELIMITED_BYTE_LIMIT),
    NOTE(NOTE_BYTE_LIMIT);

    companion object {
        fun kind(name: String): NotebookIntegration? = when (extension(name.substringBefore('#'))) {
            "xlsx" -> WORKBOOK
            "csv", "tsv" -> DELIMITED
            "md", "mdx", "markdown" -> NOTE
            else -> null
        }
    }
}
