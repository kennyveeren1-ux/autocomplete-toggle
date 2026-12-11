import * as vscode from 'vscode';
import { DisableFailedError, describeEntry, describeError, stateAfter, ToggleEngine, ToggleResult } from './core/engine';
import { ALL_MANAGED_KEYS } from './core/settings';
import { Conflict } from './core/types';

export const COMMANDS = {
  toggle: 'autocompleteToggle.toggle',
  turnOff: 'autocompleteToggle.turnOff',
  turnOn: 'autocompleteToggle.turnOn',
  showDetails: 'autocompleteToggle.showDetails',
} as const;

/** Context key users can reference in their own keybinding `when` clauses. */
export const CONTEXT_KEY_OFF = 'autocompleteToggle.isOff';

const CONFIG_SECTION = 'autocompleteToggle';
type NotificationStyle = 'statusBar' | 'notification' | 'none';

/** Owns the UI: commands, status bar item, messages and the details output channel. */
export class AutocompleteToggleController implements vscode.Disposable {
  private readonly statusItem: vscode.StatusBarItem;
  private readonly output: vscode.OutputChannel;
  private readonly disposables: vscode.Disposable[] = [];
  private conflicts: readonly Conflict[] = [];
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(private readonly engine: ToggleEngine) {
    this.statusItem = vscode.window.createStatusBarItem('autocompleteToggle.status', vscode.StatusBarAlignment.Right, 1000);
    this.statusItem.name = 'Autocomplete Toggle';
    this.statusItem.command = COMMANDS.toggle;
    this.output = vscode.window.createOutputChannel('Autocomplete Toggle');

    this.disposables.push(
      this.statusItem,
      this.output,
      vscode.commands.registerCommand(COMMANDS.toggle, () => this.toggle()),
      vscode.commands.registerCommand(COMMANDS.turnOff, () => this.turnOff()),
      vscode.commands.registerCommand(COMMANDS.turnOn, () => this.turnOn()),
      vscode.commands.registerCommand(COMMANDS.showDetails, () => this.showDetails()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(CONFIG_SECTION) || ALL_MANAGED_KEYS.some((k) => event.affectsConfiguration(k))) {
          this.scheduleRefresh();
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleRefresh()),
      // The state can differ per file type (e.g. Markdown has suggestions off by default).
      vscode.window.onDidChangeActiveTextEditor(() => this.scheduleRefresh()),
      // Another window may have toggled; its globalState change is visible here when we regain focus.
      vscode.window.onDidChangeWindowState((state) => {
        if (state.focused) {
          this.scheduleRefresh();
        }
      }),
    );
  }

  /** Called once on activation. */
  async initialize(): Promise<void> {
    try {
      const result = await this.engine.onActivate({
        disableOnStartup: getConfig().get<boolean>('disableOnStartup', false),
      });
      if (result) {
        this.log(`Turned autocomplete off on startup.`);
      }
    } catch (error) {
      this.reportError('Could not turn autocomplete off on startup', error);
    }
    await this.refresh();
  }

  async toggle(): Promise<void> {
    // engine.toggle() decides ON/OFF inside its queue, so rapid repeated key
    // presses alternate correctly instead of racing.
    const language = activeLanguageId();
    const wasOff = this.engine.isDisabled(language);
    await this.run(() => this.engine.toggle(language), wasOff ? 'Could not turn autocomplete on' : 'Could not turn autocomplete off');
  }

  async turnOff(): Promise<void> {
    await this.run(() => this.engine.disable(activeLanguageId()), 'Could not turn autocomplete off');
  }

  async turnOn(): Promise<void> {
    await this.run(() => this.engine.enable(activeLanguageId()), 'Could not turn autocomplete on');
  }

  async showDetails(): Promise<void> {
    const snapshot = this.engine.getSnapshot();
    const conflicts = snapshot ? await this.safeFindConflicts() : [];
    const state = this.engine.getState(activeLanguageId());
    const lines: string[] = [];
    lines.push(`Autocomplete Toggle — ${new Date().toLocaleString()}`);
    lines.push(`State: ${state === 'off' ? 'OFF' : 'ON'}`);
    if (snapshot) {
      const what = snapshot.mode === 'on' ? 'Turned ON' : 'Turned OFF';
      lines.push(`${what} by this extension at: ${snapshot.createdAt}`);
      lines.push(`User settings changed by this extension (${snapshot.entries.length}):`);
      for (const entry of snapshot.entries) {
        const original = entry.hadUserValue ? JSON.stringify(entry.originalValue) : '(not set — VS Code default)';
        lines.push(`  • ${describeEntry(entry)}: ${original} → ${JSON.stringify(entry.appliedValue)}`);
      }
      if (snapshot.entries.length === 0) {
        lines.push('  (none — your settings already matched)');
      }
      lines.push('Toggling again restores your own settings exactly.');
    } else {
      lines.push('Your own settings are in use (this extension has not changed anything).');
    }
    if (conflicts.length > 0) {
      lines.push('');
      lines.push('Workspace settings that override your user settings in this window');
      lines.push('(this extension never edits workspace files; change these yourself if needed):');
      for (const c of conflicts) {
        const where = c.scope === 'workspaceFolder' ? `folder "${c.folder}"` : 'workspace';
        lines.push(`  • ${describeEntry(c)} = ${JSON.stringify(c.value)}  (${where})`);
      }
    }
    lines.push('');
    lines.push('Other AI extensions (other than GitHub Copilot) can still show their own suggestions;');
    lines.push('see the README section "What this extension does not control".');
    this.output.appendLine(lines.join('\n'));
    this.output.appendLine('');
    this.output.show(true);
  }

  dispose(): void {
    this.disposed = true;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    vscode.Disposable.from(...this.disposables).dispose();
  }

  // ---------------------------------------------------------------------------

  private async run(operation: () => Promise<ToggleResult>, errorPrefix: string): Promise<void> {
    try {
      this.report(await operation());
    } catch (error) {
      this.reportError(errorPrefix, error);
    } finally {
      await this.refresh();
    }
  }

  // Toasts below are not awaited: awaiting would keep the command (and the status
  // bar refresh) pending until the user dismissed the message.
  private report(result: ToggleResult): void {
    const state = stateAfter(result);
    const stateText = state === 'off' ? 'OFF' : 'ON';

    switch (result.kind) {
      case 'alreadyDisabled':
      case 'alreadyOn':
        this.notify(`Autocomplete is already ${stateText}`);
        return;
      case 'disabled':
      case 'turnedOn':
        this.log(`Turned autocomplete ${stateText}: ${result.changed.map(describeEntry).join(', ') || 'no changes needed'}.`);
        this.notify(`Autocomplete is now ${stateText}`);
        if (result.conflicts.length > 0) {
          const verb = state === 'off' ? 'on' : 'off';
          void vscode.window
            .showWarningMessage(
              `Autocomplete is ${stateText} in your user settings, but ${result.conflicts.length} workspace setting(s) in this window still turn some suggestions ${verb}.`,
              'Show Details',
            )
            .then((choice) => (choice === 'Show Details' ? this.showDetails() : undefined));
        }
        return;
      case 'restored':
        this.log(`Restored your own settings: ${result.restored.map(describeEntry).join(', ') || 'nothing to change'}.`);
        if (result.keptUserChanges.length > 0) {
          this.log(`Kept your manual changes: ${result.keptUserChanges.map(describeEntry).join(', ')}.`);
        }
        if (result.failed.length > 0) {
          for (const f of result.failed) {
            this.log(`Failed to restore ${describeEntry(f.entry)}: ${describeError(f.error)}`);
          }
          void vscode.window
            .showErrorMessage(
              `Could not restore ${result.failed.length} setting(s). Fix your settings file and run "Toggle Autocomplete" again.`,
              'Open User Settings (JSON)',
              'Show Details',
            )
            .then((choice) => this.handleErrorChoice(choice));
          return;
        }
        this.notify(`Autocomplete is now ${stateText}`);
        if (result.keptUserChanges.length > 0) {
          void vscode.window
            .showInformationMessage(
              `You changed ${result.keptUserChanges.length} of these setting(s) yourself in the meantime; your changes were kept.`,
              'Show Log',
            )
            .then((choice) => (choice === 'Show Log' ? this.output.show(true) : undefined));
        }
        return;
    }
  }

  private notify(message: string): void {
    const style = getConfig().get<NotificationStyle>('notificationStyle', 'notification');
    if (style === 'notification') {
      void vscode.window.showInformationMessage(message);
    } else if (style === 'statusBar') {
      vscode.window.setStatusBarMessage(`$(info) ${message}`, 2500);
    }
  }

  private reportError(prefix: string, error: unknown): void {
    const detail = error instanceof DisableFailedError ? describeError(error.cause) : describeError(error);
    this.log(`${prefix}: ${detail}`);
    void vscode.window
      .showErrorMessage(`${prefix}: ${detail}`, 'Open User Settings (JSON)', 'Show Details')
      .then((choice) => this.handleErrorChoice(choice));
  }

  private async handleErrorChoice(choice: string | undefined): Promise<void> {
    if (choice === 'Open User Settings (JSON)') {
      await vscode.commands.executeCommand('workbench.action.openSettingsJson');
    } else if (choice === 'Show Details') {
      await this.showDetails();
    }
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, 300);
  }

  private async refresh(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const snapshot = this.engine.getSnapshot();
    const off = this.engine.isDisabled(activeLanguageId());
    // Conflicts only matter when the extension has changed something.
    this.conflicts = snapshot ? await this.safeFindConflicts() : [];
    if (this.disposed) {
      return;
    }
    await vscode.commands.executeCommand('setContext', CONTEXT_KEY_OFF, off);
    this.renderStatus(off, snapshot !== undefined);
  }

  private renderStatus(off: boolean, changedByExtension: boolean): void {
    if (!getConfig().get<boolean>('showStatusBarItem', true)) {
      this.statusItem.hide();
      return;
    }
    const partial = this.conflicts.length > 0;
    // OFF is shown with a coloured background so the state is obvious at a glance.
    const icon = partial ? '$(warning)' : off ? '$(circle-slash)' : '$(check)';
    this.statusItem.text = `${icon} Autocomplete: ${off ? 'OFF' : 'ON'}`;
    this.statusItem.backgroundColor = partial
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : off
        ? new vscode.ThemeColor('statusBarItem.errorBackground')
        : undefined;

    const tooltip = new vscode.MarkdownString(undefined, true);
    if (off) {
      tooltip.appendMarkdown(
        changedByExtension
          ? '**Autocomplete is OFF.** VS Code will not pop up suggestions or show inline suggestions automatically.'
          : '**Autocomplete is OFF** in your VS Code settings for this file type. Toggle to turn it on.',
      );
    } else {
      tooltip.appendMarkdown(
        changedByExtension
          ? '**Autocomplete is ON.** It was turned on by this extension; toggle to go back to your own settings.'
          : '**Autocomplete is ON.** Your normal VS Code suggestion settings are active.',
      );
    }
    if (partial) {
      tooltip.appendMarkdown(
        `\n\n$(warning) ${this.conflicts.length} workspace setting(s) in this window override this. Run **Autocomplete Toggle: Show Details**.`,
      );
    }
    tooltip.appendMarkdown('\n\nClick, or run **Toggle Autocomplete**, to switch.');
    this.statusItem.tooltip = tooltip;
    this.statusItem.accessibilityInformation = { label: `Autocomplete is ${off ? 'off' : 'on'}. Activate to toggle.` };
    this.statusItem.show();
  }

  private async safeFindConflicts(): Promise<readonly Conflict[]> {
    try {
      return await this.engine.findConflicts();
    } catch (error) {
      this.log(`Could not check workspace settings: ${describeError(error)}`);
      return [];
    }
  }

  private log(message: string): void {
    this.output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
  }
}

function activeLanguageId(): string | undefined {
  return vscode.window.activeTextEditor?.document.languageId;
}

function getConfig(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}
