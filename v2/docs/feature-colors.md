# HQ feature colors

[Design guide](../DESIGN.md#color-and-state) · [Feature assignments](../src/icons/catalog.ts) · [Desktop tokens](../src/tokens.css) · [iOS contrast](../native/HQNavigation.swift)

Use the six **More** colors for built-in feature icons and dashboard graphics on desktop, iPhone and iPad. A person who recognizes the orange Jobs calendar in More should see orange again when they find Jobs in search or choose the Jobs idea in Add Tile.

## Choosing a color

1. Reuse the feature's existing hue. Check the destination and its aliases in the shared catalog first. Use blue for an unassigned destination.
2. For a new category, choose one of the six hues and register it under a stable key. The color follows the category when a list is sorted, a pin moves, an idea is ranked for a different Bot or a label is translated.
3. Put color on the identifying mark. Keep titles, counts, dividers and disclosure marks neutral. A dashboard card can carry a faint wash of its own hue. Keep data and labels readable on the actual surface.

| Hue | Examples in HQ | Task views | Built-in Tiles |
| --- | --- | --- | --- |
| Blue | Tasks, Bots, Files | All, Bots | Metrics with a single value and trends |
| Indigo | Kanban, Memory, Settings | Upcoming | Charts and text reports |
| Teal | Tiles, Sessions, Usage | Goals | Progress bars and rings, grouped metrics and status card backgrounds |
| Orange | Jobs, Favorites, Skills | Today, Suggestions | Lists, weather and Jobs ideas |
| Green | Projects, Changes, Status | Logbook | Review and server status ideas |
| Pink | Inbox, Artifacts | Inbox | Mail and contacts ideas |

## Examples

| Tasks in dark mode | Tiles in light mode |
| --- | --- |
| [![Today in orange, Upcoming in indigo and Inbox in pink above a custom purple list](workspace-tasks.png)](workspace-tasks.png) | [![Blue revenue line, teal progress ring, indigo bars and green online status](native-tiles.png)](native-tiles.png) |
| Today stays orange when selected. The person who created the Design list chose purple. | The card type sets the chart color. The positive change and service status keep their own colors. |

## Where other colors take precedence

- **Status** keeps its own meaning. Preserve overdue dates, priority flags, waiting requests, completion, errors, warnings, destructive actions and positive or negative changes. Pair color with words, a shape or an icon.
- **Controls** use the platform's focus and selection states. Preserve rail and tab colors, selected control contrast, and the normal treatments for search, clear, pin and toolbar actions. Keep unavailable destinations neutral.
- **Personal choices** take precedence. Keep custom list colors, Bot identities, message accents, theme choices, photos, brand artwork and user-supplied Tile content intact. A preview awaiting approval may show a generic icon. Its contents stay private.

## Implementation and review

Use `placeTone` for an HQ destination and `taskTones`, `tileTones` or `ideaTones` for a built-in category. Desktop uses `data-hq-tone` and `--hq-ink`. The [iOS generator](../scripts/ios-navigation.mjs) reads the same catalog and resolves native colors through the same contrast adjustment as More. Keep these defaults in the renderer. No palette value belongs in a synced dashboard, task or preference.

Review light and dark themes, increased contrast, reduced motion and the smallest supported width. Check that a selected icon stays legible, a custom list keeps its color and an error still stands out beside a chart. Use fictional data and review both the preview and full report. Follow the [design checks](../DESIGN.md#reviewing-a-change), including the [Tasks](../tests/feature-colors-workspace.spec.ts), [Tiles](../tests/dashboard-workspace.spec.ts), [iPhone and iPad Tasks](../tests/ios/PageInputs.swift) and [native dashboard](../tests/ios/Dashboards.swift) checks.
