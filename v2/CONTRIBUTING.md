# Contributing to HQ

Keep a pull request focused on one task. Before editing, use the [design guide](DESIGN.md#before-opening-a-pr) and try the nearest existing workflow on desktop, iPhone and iPad. Decide who owns the change, where people will look for it and what should still be there when they return.

## Write the pull request

Use the [template](.github/pull_request_template.md). Keep the section headings. The description check ignores HTML comments. Replace the prompts with your own observations and check each item after verifying it.

| Section | What a reviewer needs |
| --- | --- |
| Change | The user's task, what was difficult and what they can do now. |
| Navigation | One ordinary route per affected destination and platform, plus each supported pin. Use the format below. |
| Simplicity | Name the existing home, shared component or native pattern. Explain why any new page, preference or level is needed. Identify what is local, shared or capability-dependent. |
| Design evidence | For visible changes, show fictional before and after images or a recording. Include the smallest affected layout and a meaningful state such as empty, failed or selected. For a behavior-only change, give a reproducible comparison and explain what stayed visually the same. |
| Verification | Commands, results, actual compact behavior, skipped checks and limitations. Identify the test that exercises a new or moved route. Complete all three review items on supported platforms. |

**Internal work** still needs Change and Verification. Replace the entire Navigation body with a single line such as `No UI change — Only the packaging script changed.` Omit Simplicity and the checkboxes. If the diff touches UI files such as renderer components, styles, navigation artwork, native patches or screenshot references, keep Design evidence and explain how you verified unchanged behavior and appearance. See the [file patterns](.github/check-pr.mjs). A user-visible change to copy, shortcuts, focus or failure handling counts as UI work.

### Show the ordinary route

Start in chat with menus closed or on another mobile tab with the tab controls visible and More at its root. Use the actual control names. Separate clicks or taps with `→` or `->`. The check reports counts in line order. Omit noninteractive headings, scrolling, typed queries and numeric totals. Keep confirmations, shortcuts, direct search and any extra steps needed to reveal the tabs in Verification. See [navigation limits](DESIGN.md#navigation-limits).

For example, a change to the Appearance page uses these lines under Navigation.

```md
- Desktop | settings | Settings → Appearance
- iPhone | settings | More → Settings → Appearance
- iPad | settings | More → Settings → Appearance
```

For a change to Jobs on a gateway where it can be pinned, include both paths. Each pin needs the same final label on the same platform. If a tab shortens the name, use the destination name on both lines and record the tab label in Verification. For example, the [iPad Connectors tab](tests/ios/Marketplace.swift) opens **Built-in Connectors**.

```md
- Desktop | work | More → Jobs
- Desktop | pin | Jobs
- iPhone | work | More → Jobs
- iPhone | pin | Jobs
- iPad | work | More → Jobs
- iPad | pin | Jobs
```

| Kind | What to report |
| --- | --- |
| `index` | The list itself. Use `More` on any device, `Settings` on desktop or `More → Settings` on mobile. |
| `pin` | One visible pin such as `Jobs`. Also report its ordinary `work`, `settings` or `detail` route. |
| `work` | Two actions via More, including top-level marketplace entries. |
| `settings` | Use the standard route above. On desktop at ≤800 px, verify the additional **Settings navigation** click and report it in Verification. |
| `detail` | Include the parent and every selection, such as `More → Connect Apps → Composio` or mobile `More → Settings → Appearance → App Icon`. Explain each extra level in Simplicity. |
| `action` | One control or a local menu and command. Use `Inspector` on desktop and iPad or `Chat Actions → Inspector` on iPhone. On desktop, `Settings → Add gateway`, `Settings → Manage gateways` and `Settings → Switch` act on General in two clicks at all widths. |
| `in place` | Zero navigation. Name one existing surface, such as `Chat composer`, for an inline change. |
| `unavailable` | Give the specific device or capability limitation. At least one platform must have a supported route. |

## Verify before review

1. Use Node 24 and `npm ci`. Check a draft with `npm run check:pr -- /path/to/pr.md`. Optionally append the base commit to include the committed file diff through HEAD. With no base, the local command checks the description alone. On GitHub, editing the description reruns the check against the PR diff.
2. Follow the [design checklist](DESIGN.md#reviewing-a-change). Run `npm run check:design` for UI changes and `npm run check` for shared behavior. Update the [desktop placement tests](tests/placement-workspace.spec.ts) and [mobile tests](tests/ios/Workspaces.swift) when changing routes. For a shared design rule, update the guide, implementation and tests together.
3. On a Mac with the [native build prerequisites](README.md), set `HQ_WORKSPACE_SOURCE` to a clone of the public HQ app containing the revision in [workspace.py](scripts/workspace.py). Run `npm run test:ios-tabs` and `npm run build:ios`. Run `HQ_SIM_MORE=1 npm run test:ios-native` on iPhone and repeat with `HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro` on iPad. Run the affected feature checks too. For Tiles, include `npm run test:ios-tiles`.
4. Use the [desktop](tests/support/fixture.ts) and [mobile](tests/ios/gateway.py) fictional fixtures. Exclude real chats, accounts, credentials and private paths. For a failed screenshot comparison, inspect expected, actual and diff in the `hq-visual-comparisons` Actions artifact. Follow the [reference procedure](DESIGN.md#updating-a-visual-reference) only for an intentional change.

## What runs on GitHub

[PR review](.github/workflows/hq-review.yml) checks the description, route structure, pin pairs and review evidence. [Design checks](.github/workflows/hq-design.yml) run independently on new PRs, reopened PRs and pushes, including internal changes. They cover desktop routes, search, keyboard access, theme contrast, reduced transparency, layout, visual references, native tab storage and More → Settings → Edit Tabs on both simulators.

**Reviewers** should replay the routes, compare the evidence with the nearest existing pattern and try to return with an unsent draft. Flag duplicate homes, hidden steps, untested states, missing platform behavior and unnecessary choices. The description check can count declared steps. Only a walkthrough can establish that the route and evidence describe the actual change.

To block merges on failure, require **HQ PR description**, **HQ desktop design and navigation** and **HQ iPhone and iPad navigation** in the target branch's GitHub ruleset after their first runs. Require review of changes to the checks themselves. When moving v2, merge the template with the destination repository’s existing contribution and privacy requirements.
