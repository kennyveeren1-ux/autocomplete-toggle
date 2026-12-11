# Changelog

All notable changes to this extension are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-11

### Fixed

- If autocomplete was already off in VS Code's own settings (for example on a fresh install, or in Markdown files, where VS Code has suggestions off by default), the extension showed ON and the shortcut could not turn suggestions on. The status bar now shows the real state, and the shortcut always switches it: from OFF it turns autocomplete **ON**, and pressing again puts your original OFF settings back exactly.

### Changed

- The status bar reflects the file type you are editing, so it updates when you switch between files.
- **Turn Autocomplete On** now also works when your own settings have autocomplete off.

## [1.1.0] - 2026-12-01

### Added

- GitHub Copilot's greyed-out ghost-text suggestions (`github.copilot.enable`) and next edit suggestions (`github.copilot.nextEditSuggestions.enabled`) are now also turned off while autocomplete is OFF, and restored exactly afterwards. This is on by default; set `autocompleteToggle.includeCopilot` to `false` to leave Copilot alone. It has no effect when Copilot is not installed.

## [1.0.1] - 2026-12-01

### Changed

- The state is easier to see. The status bar shows `✓ Autocomplete: ON` or `⊘ Autocomplete: OFF`, and OFF has a red background.
- Each toggle now shows a small "Autocomplete is now OFF/ON" notification by default (`autocompleteToggle.notificationStyle` defaults to `"notification"`).
- The status bar item is placed further left, so it is less likely to be pushed out of view.

## [1.0.0] - 2026-12-01

### Added

- **Toggle Autocomplete** command with a default shortcut: `Ctrl+Alt+Shift+Space` on Windows/Linux, `Cmd+Option+Shift+Space` on macOS.
- **Turn Autocomplete Off**, **Turn Autocomplete On (Restore My Settings)** and **Show Details** commands.
- Turns off `editor.quickSuggestions`, `editor.suggestOnTriggerCharacters`, `editor.wordBasedSuggestions`, `editor.inlineSuggest.enabled`, `editor.acceptSuggestionOnCommitCharacter` and `editor.tabCompletion` in user settings, including language-specific overrides.
- Exact restoration of the previous values. Settings that were not set before are removed again.
- Manual changes made while autocomplete is OFF are detected and kept.
- Workspace settings are never edited. Workspace overrides are detected and reported.
- Status bar indicator (`Autocomplete: ON` / `Autocomplete: OFF`), with a warning when workspace settings keep suggestions on.
- Settings: `autocompleteToggle.disableOnStartup`, `autocompleteToggle.showStatusBarItem`, `autocompleteToggle.notificationStyle`, `autocompleteToggle.includeParameterHints`.
- State persists across restarts, reloads and windows, and syncs with Settings Sync.
