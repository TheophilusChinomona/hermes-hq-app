# Chinese interface copy

HQ follows the device’s language preferences when the app opens. The interface supports Simplified Chinese (简体中文) and Traditional Chinese (繁體中文). An explicit script takes precedence over region. English is the fallback for missing labels. The Date language preference controls formatting separately.

## Adding copy

1. Add an English key to [the shared catalog](../src/shared/chinese.json). Put Simplified Chinese first and Traditional Chinese second. Use Taiwan terminology for the Traditional entry. Keep placeholders such as `%@` in both translations.
2. Translate the app-owned text and accessible name at the point of presentation. Keep names, messages, file paths, command text, route IDs and stored preference values unchanged. For a new search result, include both the translated label and the English term and use the same target for each.
3. Build the native app using the HQ 2 workspace script. It generates the Apple string tables after applying the Mac and mobile patches.

## Platform conventions

- Electron uses `uiText` for labels and the platform language list for menus. Provide translated option labels alongside their original values.
- SwiftUI uses native string keys for literals. Pass app-owned strings through `hqText` in UIKit and when a SwiftUI initializer receives a String variable. Add Apple permission prompts to [localized-permissions.json](../native/localized-permissions.json).

## Verification

Run the desktop localization unit tests and Playwright spec, and the native ChineseLocalizationTests on iPhone and iPad. Check first launch, direct search, saved pins, compact layouts and keyboard composition. Use fictional names that also occur in the translation catalog to catch accidental translation of user data.
