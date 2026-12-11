# Autocomplete Toggle

Turn VS Code's autocomplete, inline suggestions and GitHub Copilot's greyed-out "ghost text" **off and on with one keyboard shortcut**. When you turn it back on, your own settings come back exactly as they were.

**Supported platforms: macOS, Windows, and Linux.**

This is a standard VS Code extension. It runs only inside Visual Studio Code and has no effect on any other application, on your operating system's keyboard or text-completion settings, or on browsers. It needs no system permissions (no Accessibility, Screen Recording or Full Disk Access) and no internet connection.

## Why use it?

- You're writing prose, notes or comments and the suggestion popup keeps getting in the way.
- You're practising, teaching, or doing a coding interview and want to type everything yourself.
- You're screen-sharing or recording and want a calm editor.
- You want suggestions *most* of the time, but need them out of the way for a while.

Changing these settings by hand each time is slow and easy to get wrong. This extension does it in one keystroke and puts back your exact previous values.

## Installation

**From the Visual Studio Marketplace:** open the Extensions view (`Ctrl+Shift+X` / `Cmd+Shift+X`), search for **Autocomplete Toggle**, and click **Install**.

**From a `.vsix` file:** in the Extensions view, open the `…` menu → **Install from VSIX…**, and choose the file. Or run:

```bash
code --install-extension autocomplete-toggle-1.2.0.vsix
```

## Usage

| | Windows / Linux | macOS |
|---|---|---|
| **Toggle Autocomplete** (default shortcut) | `Ctrl+Alt+Shift+Space` | `Cmd+Option+Shift+Space` |

Each press switches autocomplete between **ON** and **OFF**:

- If autocomplete is **ON**, pressing turns it **OFF**. Pressing again restores your settings.
- If autocomplete is already **OFF** in your VS Code settings (for example a fresh install, or a Markdown file, where VS Code has suggestions off by default), pressing turns it **ON**. Pressing again puts your original OFF settings back.

The shortcut is a normal VS Code keybinding. It only works while a VS Code window is focused.

### Command Palette

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run:

- **Toggle Autocomplete**: switch between OFF and ON
- **Autocomplete Toggle: Turn Autocomplete Off**
- **Autocomplete Toggle: Turn Autocomplete On (Restore My Settings)**
- **Autocomplete Toggle: Show Details**: lists exactly what was changed, and any workspace settings that still turn suggestions on

### Changing the shortcut

1. Open **Keyboard Shortcuts**: `Ctrl+K Ctrl+S` (Windows/Linux) or `Cmd+K Cmd+S` (macOS), or **File/Code → Preferences → Keyboard Shortcuts**.
2. Search for `Toggle Autocomplete`.
3. Double-click the entry, press the key combination you want, and press `Enter`.

You can also add it to your `keybindings.json`:

```json
{ "key": "ctrl+alt+a", "command": "autocompleteToggle.toggle" }
```

The context key `autocompleteToggle.isOff` is available for `when` clauses in your own keybindings.

### Status bar

The right side of the status bar (the bar along the bottom of the window) always shows the current state:

- **`✓ Autocomplete: ON`**: normal colours.
- **`⊘ Autocomplete: OFF`**: red background, so you can see at a glance that suggestions are off.
- **`⚠ Autocomplete: OFF`**: yellow background. Autocomplete is off, but a workspace setting still turns some suggestions on in this window. Hover over it for details.

Click the item to toggle. Each time you toggle, a small notification also says **"Autocomplete is now OFF"** or **"Autocomplete is now ON"**. If you find that too much, set `autocompleteToggle.notificationStyle` to `"statusBar"` or `"none"`.

If you can't see the status bar, turn it on with **View → Appearance → Status Bar**.

You can hide the indicator with `autocompleteToggle.showStatusBarItem`.

## What "autocomplete OFF" changes

When you turn autocomplete off, the extension writes these **built-in VS Code settings** to your **user** settings:

| Setting | Value while OFF | What it stops |
|---|---|---|
| `editor.quickSuggestions` | `{ "other": "off", "comments": "off", "strings": "off" }` | The suggestion list popping up as you type |
| `editor.suggestOnTriggerCharacters` | `false` | The suggestion list opening after trigger characters such as `.` |
| `editor.wordBasedSuggestions` | `"off"` | Suggestions built from words in your documents |
| `editor.inlineSuggest.enabled` | `false` | Inline "ghost text" suggestions shown through VS Code's inline-completion API |
| `editor.acceptSuggestionOnCommitCharacter` | `false` | Characters such as `.` or `;` accepting a suggestion |
| `editor.tabCompletion` | `"off"` | `Tab` inserting the best-matching completion (only changed if you had turned it on) |
| `editor.parameterHints.enabled` | `false` | *Optional, off by default.* The function-signature popup (see settings) |
| `github.copilot.enable` | every entry `false` | GitHub Copilot's greyed-out ghost-text suggestions. *Only if Copilot is installed; can be switched off in settings* |
| `github.copilot.nextEditSuggestions.enabled` | `false` | Copilot's "next edit" suggestions. *Only if Copilot is installed; can be switched off in settings* |

Notes:

- **Only settings that are currently ON are changed.** If you already have one of them off, the extension leaves it alone.
- **Language-specific settings are handled.** Some language extensions add their own defaults (for example `"[yaml]": { "editor.quickSuggestions": … }`). VS Code ranks these above your general user settings, so for those languages the extension also writes a `[language]` override in your user settings. It removes the override again when you toggle back on.
- **You can still ask for suggestions manually.** `Ctrl+Space` (Trigger Suggest) still works while autocomplete is OFF. Only *automatic* suggestions are turned off.
- **Things that are not autocomplete are left alone:** bracket and quote auto-closing, HTML auto-closing tags, hovers, inlay hints, code actions, formatting, snippets you insert on purpose, and so on.

## What "autocomplete ON" turns on

When your own settings have autocomplete off and you switch it **ON**, the extension sets these to VS Code's normal values, only where they are currently off:

| Setting | Value while ON |
|---|---|
| `editor.quickSuggestions` | `{ "other": "on", "comments": "off", "strings": "off" }` (VS Code default) |
| `editor.suggestOnTriggerCharacters` | `true` |
| `editor.wordBasedSuggestions` | `"matchingDocuments"` (VS Code default) |
| `editor.inlineSuggest.enabled` | `true` |

It never turns on Copilot, Tab completion or commit-character acceptance on your behalf. The ON/OFF state is judged by `editor.quickSuggestions` (suggestions while you type) for the file you are editing.

## How restoration works

Restoring works the same way in both directions. Whichever way the extension switched, toggling again returns to **your own settings**.

1. **Turning OFF (or ON):** the extension records the current user-level value of each setting it is about to change (including "not set, VS Code default in use"). It saves that record, then writes the OFF values.
2. **Turning ON:** for each recorded setting, the extension checks whether it still holds the value the extension wrote.
   - **If it does,** the original value is put back. If the setting was not set before, it is **removed** again, so you go back to VS Code's default and no extra lines are left in `settings.json`.
   - **If it doesn't,** you (or Settings Sync, or another tool) changed it in the meantime. **Your change is kept** and not overwritten, and the extension tells you which settings it left as you set them.

The record is stored in the extension's private VS Code storage, not in a file in your project. Because of that:

- **Restarting VS Code or reloading the window** keeps the current state. If autocomplete was OFF, it is still OFF and can still be restored.
- **Multiple windows:** user settings apply to every VS Code window, so the toggle does too. Toggling in one window updates the others; their status bar refreshes when you switch to them.
- **Settings Sync:** if you sync settings, the record syncs with them, so another machine that receives the OFF values can also restore them.
- If a write fails while turning OFF (for example, `settings.json` contains a syntax error), any partial changes are rolled back. If a write fails while turning ON, the extension stays OFF for the settings it could not restore, and you can try again.

### Workspace settings

The extension **never edits workspace settings** (`.vscode/settings.json`, `.code-workspace` files or folder settings). Those files often belong to a shared project and are committed to source control.

Workspace settings take precedence over user settings. If a workspace explicitly turns a suggestion feature on (for example `"editor.quickSuggestions": true` in `.vscode/settings.json`), that feature stays on in that workspace. The status bar shows a warning, and **Show Details** lists the exact settings, so you can change them yourself if you want to.

## Settings

| Setting | Default | Description |
|---|---|---|
| `autocompleteToggle.disableOnStartup` | `false` | Turn autocomplete off automatically when VS Code starts. |
| `autocompleteToggle.showStatusBarItem` | `true` | Show the `Autocomplete: ON/OFF` status bar item. |
| `autocompleteToggle.notificationStyle` | `"notification"` | How each toggle is confirmed: `"notification"` (small toast saying "Autocomplete is now OFF/ON"), `"statusBar"` (brief status-bar message), or `"none"`. Warnings and errors are always shown. |
| `autocompleteToggle.includeCopilot` | `true` | Also turn off GitHub Copilot's ghost-text and next edit suggestions while autocomplete is OFF. Has no effect if Copilot isn't installed. |
| `autocompleteToggle.includeParameterHints` | `false` | Also turn off the parameter-hints (signature help) popup while autocomplete is OFF. Takes effect the next time you turn autocomplete off. |

## What this extension does not control

This extension controls **VS Code's built-in suggestion settings**. It does not claim to disable every possible kind of completion:

- **GitHub Copilot:** by default, the extension also switches off Copilot's own documented settings for ghost text (`github.copilot.enable`) and next edit suggestions (`github.copilot.nextEditSuggestions.enabled`), then restores them. It changes only those settings, through the normal VS Code settings API. Copilot Chat and the rest of Copilot keep working. Set `autocompleteToggle.includeCopilot` to `false` to leave Copilot alone.
- **Other AI extensions** (for example Continue, Codeium/Windsurf, Tabnine, Amazon Q) are **not** reconfigured. There is no public VS Code API for one extension to disable another extension's features.
  - Some of these extensions show ghost text through VS Code's standard inline-completion API. `editor.inlineSuggest.enabled: false` hides those inline suggestions, so their ghost text usually stops while autocomplete is OFF. This depends on how each extension is built.
  - Chat panels, code-review comments, custom popups and anything else an extension draws itself are **not** affected. Use that extension's own settings or commands (or disable the extension) to control them.
- **Language extensions** can still provide completions when you request them with `Ctrl+Space`.
- **Emmet** abbreviations no longer pop up in the suggestion list. If you have turned on `emmet.triggerExpansionOnTab`, `Tab` still expands Emmet abbreviations.
- **Editors other than VS Code** (including VS Code forks such as Cursor) may have their own completion systems. This extension is built and tested for Visual Studio Code.
- **Policy-managed settings** set by an administrator cannot be changed by extensions.

## Troubleshooting

**Suggestions still appear while autocomplete is OFF.**
Greyed-out text inside your line comes from an AI extension. Copilot is handled automatically, unless you set `includeCopilot` to `false`. For other AI extensions, use their own settings. Run **Autocomplete Toggle: Show Details**. Check for workspace settings that override yours (see [Workspace settings](#workspace-settings)), and check whether the suggestions come from a third-party extension.

**The shortcut does nothing.**
Open Keyboard Shortcuts and search for `Toggle Autocomplete`. If another command uses the same keys, a "conflict" note is shown there. Assign a different shortcut. On some keyboard layouts and Linux desktops, the system may capture `Ctrl+Alt+Shift+Space` first.

**"Could not update user settings."**
VS Code could not write `settings.json`, usually because it contains a syntax error. Choose **Open User Settings (JSON)**, fix the error, then toggle again.

**I uninstalled or disabled the extension while autocomplete was OFF.**
The OFF values stay in your user settings. Re-enable the extension and run **Toggle Autocomplete** to restore them. You can also remove the listed settings from `settings.json` by hand. **Turn autocomplete ON before uninstalling.**

**The status bar shows the wrong state in another window.**
Click into that window. The status refreshes when the window gains focus, or when any of the managed settings change.

## Privacy and security

- No telemetry, no analytics, and no network access.
- Reads and writes only the settings listed above, through the official VS Code configuration API.
- Stores its restore record only in VS Code's extension storage (`globalState`).
- Does not read your files or source code.
- Works in Restricted Mode (untrusted workspaces).

## Reporting issues

Please open an issue at <https://github.com/kennyveeren1-ux/autocomplete-toggle/issues>. Include:

- Your VS Code version (**Help → About**) and operating system
- The output of **Autocomplete Toggle: Show Details**
- What you expected and what happened

## License

[MIT](LICENSE)
