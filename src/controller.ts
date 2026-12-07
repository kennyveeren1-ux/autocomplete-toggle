import * as vscode from 'vscode';
import { DisableFailedError, DisableResult, describeEntry, describeError, EnableResult, ToggleEngine } from './core/engine';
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
      if (result?.kind === 'disabled') {
        this.log(`Turned autocomplete off on startup (${result.changed.length} setting(s) changed).`);
      }
    } catch (error) {
      this.reportError('Could not turn autocomplete off on startup', error);
    }
    await this.refresh();
  }

  async toggle(): Promise<void> {
    // engine.toggle() decides ON/OFF inside its queue, so rapid repeated key
    // presses alternate correctly instead of racing.
    const wasOff = this.engine.isDisabled();
    try {
      const result = await this.engine.toggle();
      if (result.kind === 'disabled' || result.kind === 'alreadyDisabled') {
        this.afterDisable(result);
      } else {
        this.afterEnable(result);
      }
    } catch (error) {
      this.reportError(wasOff ? 'Could not turn autocomplete back on' : 'Could not turn autocomplete off', error);
    } finally {
      await this.refresh();
    }
  }

  async turnOff(): Promise<void> {
    try {
      this.afterDisable(await this.engine.disable());
    } catch (error) {
      this.reportError('Could not turn autocomplete off', error);
    } finally {
      await this.refresh();
    }
  }

  async turnOn(): Promise<void> {
    try {
      this.afterEnable(await this.engine.enable());
    } catch (error) {
      this.reportError('Could not turn autocomplete back on', error);
    } finally {
      await this.refresh();
    }
  }

  async showDetails(): Promise<void> {
    const snapshot = this.engine.getSnapshot();
    const conflicts = await this.safeFindConflicts();
    const lines: string[] = [];
    lines.push(`Autocomplete Toggle — ${new Date().toLocaleString()}`);
    lines.push(`State: ${snapshot ? 'OFF' : 'ON'}`);
    if (snapshot) {
      lines.push(`Turned off at: ${snapshot.createdAt}`);
      lines.push(`User settings changed by this extension (${snapshot.entries.length}):`);
      for (const entry of snapshot.entries) {
        const original = entry.hadUserValue ? JSON.stringify(entry.originalValue) : '(not set — VS Code default)';
        lines.push(`  • ${describeEntry(entry)}: ${original} → ${JSON.stringify(entry.appliedValue)}`);
      }
      if (snapshot.entries.length === 0) {
        lines.push('  (none — your settings already had these features off)');
      }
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

  // Toasts below are not awaited: awaiting would keep the command (and the status
  // bar refresh) pending until the user dismissed the message.

  private afterDisable(result: DisableResult): void {
    if (result.kind === 'alreadyDisabled') {
      this.notify('Autocomplete is already off');
      return;
    }
    this.log(`Turned autocomplete off: ${result.changed.map(describeEntry).join(', ') || 'no changes needed'}.`);
    this.notify('Autocomplete is now OFF');
    if (result.conflicts.length > 0) {
      void vscode.window
        .showWarningMessage(
          `Autocomplete is off in your user settings, but ${result.conflicts.length} workspace setting(s) in this window still turn suggestions on.`,
          'Show Details',
        )
        .then((choice) => (choice === 'Show Details' ? this.showDetails() : undefined));
    }
  }

  private afterEnable(result: EnableResult): void {
    if (result.kind === 'notDisabled') {
      this.notify('Autocomplete is already on');
      return;
    }
    this.log(`Restored: ${result.restored.map(describeEntry).join(', ') || 'nothing'}.`);
    if (result.keptUserChanges.length > 0) {
      this.log(`Kept your manual changes: ${result.keptUserChanges.map(describeEntry).join(', ')}.`);
    }

    if (result.failed.length > 0) {
      for (const f of result.failed) {
        this.log(`Failed to restore ${describeEntry(f.entry)}: ${describeError(f.error)}`);
      }
      void vscode.window
        .showErrorMessage(
          `Could not restore ${result.failed.length} setting(s). Autocomplete is still partly off; fix your settings file and run "Toggle Autocomplete" again.`,
          'Open User Settings (JSON)',
          'Show Details',
        )
        .then((choice) => this.handleErrorChoice(choice));
      return;
    }

    this.notify('Autocomplete is now ON');
    if (result.keptUserChanges.length > 0) {
      void vscode.window
        .showInformationMessage(
          `Autocomplete is back on. You changed ${result.keptUserChanges.length} setting(s) while it was off; your changes were kept.`,
          'Show Log',
        )
        .then((choice) => (choice === 'Show Log' ? this.output.show(true) : undefined));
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
    const off = this.engine.isDisabled();
    this.conflicts = off ? await this.safeFindConflicts() : [];
    if (this.disposed) {
      return;
    }
    await vscode.commands.executeCommand('setContext', CONTEXT_KEY_OFF, off);
    this.renderStatus(off);
  }

  private renderStatus(off: boolean): void {
    if (!getConfig().get<boolean>('showStatusBarItem', true)) {
      this.statusItem.hide();
      return;
    }
    const partial = off && this.conflicts.length > 0;
    // OFF is shown with a coloured background so the state is obvious at a glance.
    const icon = partial ? '$(warning)' : off ? '$(circle-slash)' : '$(check)';
    this.statusItem.text = `${icon} Autocomplete: ${off ? 'OFF' : 'ON'}`;
    this.statusItem.backgroundColor = partial
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : off
        ? new vscode.ThemeColor('statusBarItem.errorBackground')
        : undefined;

    const tooltip = new vscode.MarkdownString(undefined, true);
    tooltip.appendMarkdown(
      off
        ? '**Autocomplete is OFF.** VS Code will not pop up suggestions or show inline suggestions automatically.'
        : '**Autocomplete is ON.** Your normal VS Code suggestion settings are active.',
    );
    if (partial) {
      tooltip.appendMarkdown(
        `\n\n$(warning) ${this.conflicts.length} workspace setting(s) still turn suggestions on in this window. Run **Autocomplete Toggle: Show Details**.`,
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

function getConfig(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}
