## Change

<!-- Describe the user's task and outcome. Link the issue if there is one.
Start with DESIGN.md → Before opening a PR. See CONTRIBUTING.md for route examples.
Check the draft with npm run check:pr -- /path/to/pr.md. -->

## Navigation

<!--
Start in chat with menus closed or on a mobile tab with More at its root.
Write one route per line. Repeat the device for each route. Use the visible labels.
- Desktop | work | More → Jobs
- Desktop | pin | Jobs
- iPhone | settings | More → Settings → Appearance
- iPad | detail | More → Settings → Appearance → App Icon

Pin = 1 plus a matching ordinary route. Work = 2 via More.
Settings = 2 on desktop (verify 3 at ≤800 px), 3 on mobile via More → Settings.
Use "index" for More or the Settings list itself.
Detail = parent path + each selection. Action = 1 or 2 from the current context.
Use "in place" with a surface for zero navigation or "unavailable" with a reason.
Internal only? Replace all three lines with "No UI change — " and the reason.
Remove Simplicity and the checkboxes. Keep Design evidence if UI files changed.
-->

- Desktop |
- iPhone |
- iPad |

## Simplicity

<!-- Which surface owns this task? Name the existing component or native pattern reused.
Explain any new page, level, choice or exception. What stays local and what is shared? -->

## Design evidence

<!-- Show the changed view with fictional data. Link before/after images or a recording.
Include the smallest layout and a relevant edge state. For invisible changes, explain
what stayed the same and give a reproducible test or comparison. -->

## Verification

<!-- Give commands, results, skips and platform limitations. Note compact counts and any
extra steps getting back to the starting tab. Include the test covering each new route. -->

- [ ] I checked the ordinary route, supported pins, direct search and return to the same Bot, gateway and draft.
- [ ] I checked both themes, compact and large text layouts, contrast, reduced motion and relevant failure states.
- [ ] I checked keyboard focus and dismissal, touch targets and VoiceOver on supported platforms.
