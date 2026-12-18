# Using Tiles

On desktop, iPhone and iPad open **More → Tiles**, or pin Tiles for one-click or one-tap access. The page is shared across Bots. Each tile keeps its own Bot and source.

Type in **Describe a new tile** and press Return or tap **Add Tile**. Your description opens in **Ask a Bot** for review. Use the magnifying glass to search existing tiles.

You can also open **Add Tile** with an empty field. Type what you want to see, or pick a Bot under **Made By** and choose an idea. **Fit** marks ideas that match the Bot’s name or role. **More Ideas** shows the full list. You can edit any suggestion before sending.

- For a custom tile, try “Show new leads, open deals and monthly sales.” Choose **Full report** for several sections in one file. Choose **Review in chat** to check the draft, then send it when ready. Use **Add to Tiles** on the reply. On iOS, this action is in the reply menu.
- For **Token usage** or **Scheduled jobs**, choose **Live data** and select a Bot. The preview refreshes every 30 seconds while visible without sending a prompt.
- For an existing file or link, choose **Files**. On iPhone and iPad, search files and links from chats. On desktop, choose **Add a file**, **From chat** or **Web link**.

You can switch between sources and return to your prompt while the form is open. See Add Tile on [desktop](tiles-add-desktop.png), [iPhone](tiles-add-iphone.png) and [iPad](tiles-add-ipad.png).

Choose **Show preview** on a synced card to allow just that source on this device. Tap an approved card to open the full report. Each device reads live data from its own connection. A file on your Mac needs to be accessible through the same Bot’s gateway to work on iOS.

Choose **Edit** to move, resize or remove tiles, then **Done**. Removing a tile leaves the source file intact. Pages, order, sizes and source paths sync. On desktop, the tile menu also provides keyboard controls. Escape cancels a drag and **Undo tile change** reverses the last move or edit.

To keep approved cards in view while chatting, use **Page options → Open dashboard window** on desktop. On iOS, **Page report** in the Bot filter or **View As** menu opens a resizable report for the approved native cards on this page.

![Example Tiles board with sales, launch progress, signups and service status](native-tiles.png)

<img src="tiles-iphone.png" height="410" alt="iPhone board with token usage, launch progress, leads and jobs"> <img src="tiles-add-iphone.png" height="410" alt="Add Tile on iPhone with a prompt, Bot portraits and suggested ideas"> <img src="tiles-ipad.png" height="410" alt="iPad in dark mode showing the launch report over the board">

## Read and share a report

Open a tile for its full contents. **As of** comes from the data source. **Checked** records the last successful read. A linked job has its own run status. When a refresh fails, the open preview keeps its last successful data and offers a retry. Rereading a file does not generate fresh data. A scheduled Bot update can use model tokens.

Choose **Comment** on a native section. For a custom HTML tile, select an element with **Ask Bot** on desktop or **Comment on the Page** on iOS. Add several comments and choose **Review in chat** to edit the draft before sending.

**Save password-protected report** makes an offline HTML copy of all native sections and their source labels. Check the contents before sharing. Use a unique passphrase of at least 10 characters and send it separately. Anyone with the file and password can read the snapshot. HQ cannot recover the password or revoke a copy. No report is uploaded. For a snapshot of the tile face, use **Save tile as PNG** on desktop or **Share as Image** on iOS.

## Author a native tile

Save this example as `launch.tile.json` and add it from **File**. The first card appears on the board. Open it to see both cards.

```json
{
  "source": "Launch checklist",
  "seconds": 60,
  "cards": [
    { "kind": "progress", "title": "Launch", "value": 18, "max": 25, "shape": "ring" },
    { "kind": "chart", "title": "Signups", "points": [12, 30, 26], "labels": ["Mon", "Tue", "Wed"], "style": "bar" }
  ]
}
```

For HTML, put the same JSON inside `<script type="application/json" id="hq-tile">…</script>` and include a static fallback for other readers. Escape literal `<` in JSON strings as `\u003c`. HTML previews run offline without executable scripts. In an existing static page with one unmarked JSON block, `<span data-hq-field="count"></span>` shows the top-level string or number named `count`. Set the HTML refresh interval with `<meta name="hq-tile-refresh" content="60">`.

The native document accepts a single card or 1–12 cards, up to 64,000 characters of JSON. Optional fields include `source`, an ISO timestamp in `asOf`, and `seconds` for the refresh interval. The default is 30 seconds. Choose 30–86400 whole seconds or 0 for manual refresh. Give each card a title and an optional caption.

| Kind | Data |
| --- | --- |
| `metric`, `trend` | A value, optional change and tone. A trend needs 2–120 numeric points. |
| `chart` | 2–120 numeric points, optional matching labels and a bar or line style. |
| `progress` | A nonnegative value, positive max and a bar or ring shape. |
| `metrics`, `list`, `status` | Items with label, value and optional tone. Up to 6 metrics or 24 rows. |
| `text` | Up to 3,000 characters of text. |

Use `good`, `bad` or `neutral` for tone.

## Optional Bot tools

Configure these tools once on the Mac that runs the Bot. A request from iPhone or iPad can use tools already configured on that Bot. For a local Bot, open **Advanced Bot settings → Apps & extensions → Manage MCP servers → Tile tools**. Review the access and choose **Add server**. Hermes needs Node.js on its command path. Start a new conversation if needed.

The bundled server offers `tiles_list`, `tiles_get`, `tiles_create`, `tiles_update` and `tiles_refresh`. It operates on managed files for that Bot, including unpinned files. It cannot pin anything. To change a managed document, get its ID and revision first. Refresh preserves the section titles and kinds. Use update for a redesign. Return the file as a MEDIA attachment for review.


## Cross-platform checks

`npm run check` exercises desktop Tiles and passes native documents through the same bundle used by iOS. On a Mac with Xcode and the mobile build source available, run `npm run test:ios-tiles` to check the Swift and web export formats, tab placements, and iPhone and iPad workflows using disposable simulators and a fictional gateway.
