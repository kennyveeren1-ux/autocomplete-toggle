/**
 * The built-in VS Code settings this extension manages, the value each one
 * gets while autocomplete is OFF, and how to tell whether a value is "off".
 */

export interface ManagedSetting {
  /** Full setting id, e.g. `editor.quickSuggestions`. */
  readonly key: string;
  /** Short human-readable label for messages. */
  readonly label: string;
  /** Value written to user settings while autocomplete is OFF. */
  readonly offValue: unknown;
  /**
   * Optional: derive the OFF value from the current effective value (used for
   * object settings such as `github.copilot.enable`, whose keys must all be turned off).
   */
  computeOffValue?(current: unknown): unknown;
  /**
   * Value written when the extension has to turn this feature ON because the user's own
   * settings have it off (e.g. a fresh install where something disabled it). Settings
   * without `onValue` are never turned on by the extension.
   */
  readonly onValue?: unknown;
  /** True if `value` already disables this feature. `undefined` means "not set" and returns false. */
  isOff(value: unknown): boolean;
}

type QuickSuggestionKind = 'other' | 'comments' | 'strings';
const QUICK_SUGGESTION_KINDS: readonly QuickSuggestionKind[] = ['other', 'comments', 'strings'];

/** VS Code's default for `editor.quickSuggestions` when a sub-key is omitted. */
const QUICK_SUGGESTION_DEFAULTS: Readonly<Record<QuickSuggestionKind, string>> = {
  other: 'on',
  comments: 'off',
  strings: 'off',
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function quickSuggestionsAreOff(value: unknown): boolean {
  if (value === false) {
    return true;
  }
  if (!isPlainObject(value)) {
    return false;
  }
  return QUICK_SUGGESTION_KINDS.every((kind) => {
    const raw = kind in value ? value[kind] : QUICK_SUGGESTION_DEFAULTS[kind];
    // Older VS Code versions used booleans for the sub-keys.
    return raw === 'off' || raw === false;
  });
}

const isFalse = (value: unknown): boolean => value === false;

/**
 * Settings that make up "autocomplete OFF".
 *
 * Settings were chosen because each one starts or inserts completions without
 * the user explicitly asking for them. Deliberately NOT included:
 *  - `editor.acceptSuggestionOnEnter`, `editor.suggestSelection`, `editor.snippetSuggestions`:
 *    they only affect an already-open suggestion list.
 *  - `editor.autoClosingBrackets`, `editor.autoClosingQuotes`, `html.autoClosingTags`:
 *    bracket/tag pairing, not completion.
 *  - `editor.hover.enabled`, `editor.inlayHints.enabled`, `editor.lightbulb.enabled`:
 *    informational UI, not completion.
 *  - Settings owned by third-party extensions. The one exception is GitHub Copilot's documented
 *    on/off settings (opt-out via `autocompleteToggle.includeCopilot`, see COPILOT_SETTINGS).
 */
export const CORE_SETTINGS: readonly ManagedSetting[] = [
  {
    key: 'editor.quickSuggestions',
    label: 'Quick suggestions while typing',
    offValue: { other: 'off', comments: 'off', strings: 'off' },
    onValue: { other: 'on', comments: 'off', strings: 'off' }, // VS Code's default
    isOff: quickSuggestionsAreOff,
  },
  {
    key: 'editor.suggestOnTriggerCharacters',
    label: 'Suggestions on trigger characters (e.g. ".")',
    offValue: false,
    onValue: true,
    isOff: isFalse,
  },
  {
    key: 'editor.wordBasedSuggestions',
    label: 'Word-based suggestions',
    offValue: 'off',
    onValue: 'matchingDocuments', // VS Code's default
    // `false` was the value type before VS Code 1.84.
    isOff: (value) => value === 'off' || value === false,
  },
  {
    key: 'editor.inlineSuggest.enabled',
    label: 'Inline suggestions (ghost text)',
    offValue: false,
    onValue: true,
    isOff: isFalse,
  },
  {
    key: 'editor.acceptSuggestionOnCommitCharacter',
    label: 'Accept suggestion on commit characters',
    offValue: false,
    isOff: isFalse,
  },
  {
    key: 'editor.tabCompletion',
    label: 'Tab completion',
    offValue: 'off',
    isOff: (value) => value === 'off',
  },
];

/** Opt-in via `autocompleteToggle.includeParameterHints`. */
export const PARAMETER_HINTS_SETTING: ManagedSetting = {
  key: 'editor.parameterHints.enabled',
  label: 'Parameter hints',
  offValue: false,
  isOff: isFalse,
};

/**
 * GitHub Copilot's own documented settings for its greyed-out "ghost text" suggestions and
 * next edit suggestions (NES). These are ordinary VS Code settings, changed through the public
 * configuration API like the built-in ones. If Copilot is not installed, the settings are not
 * registered (no default value) and the engine skips them.
 */
export const COPILOT_SETTINGS: readonly ManagedSetting[] = [
  {
    key: 'github.copilot.enable',
    label: 'GitHub Copilot inline suggestions',
    offValue: { '*': false },
    // Per-language entries override "*", so every entry must be switched off.
    computeOffValue: (current) => {
      const off: Record<string, boolean> = {};
      if (isPlainObject(current)) {
        for (const language of Object.keys(current)) {
          off[language] = false;
        }
      }
      off['*'] = false;
      return off;
    },
    isOff: (value) => isPlainObject(value) && value['*'] === false && Object.values(value).every((v) => v === false),
  },
  {
    key: 'github.copilot.nextEditSuggestions.enabled',
    label: 'GitHub Copilot next edit suggestions',
    offValue: false,
    isOff: isFalse,
  },
];

export interface ManagedSettingsOptions {
  readonly includeParameterHints: boolean;
  readonly includeCopilot: boolean;
}

export function getManagedSettings(options: ManagedSettingsOptions): readonly ManagedSetting[] {
  return [
    ...CORE_SETTINGS,
    ...(options.includeParameterHints ? [PARAMETER_HINTS_SETTING] : []),
    ...(options.includeCopilot ? COPILOT_SETTINGS : []),
  ];
}

/** The setting whose effective value decides whether autocomplete counts as ON or OFF. */
export const STATE_SETTING: ManagedSetting = CORE_SETTINGS[0];

/** Settings the extension turns on when the user's own settings have autocomplete off. */
export const TURN_ON_SETTINGS: readonly ManagedSetting[] = CORE_SETTINGS.filter((s) => s.onValue !== undefined);

/** The OFF value to write for `setting`, given its current effective value. */
export function offValueFor(setting: ManagedSetting, current: unknown): unknown {
  return setting.computeOffValue ? setting.computeOffValue(current) : setting.offValue;
}

/** Every key the extension may ever touch (used for change listeners and language discovery). */
export const ALL_MANAGED_KEYS: readonly string[] = [...CORE_SETTINGS, PARAMETER_HINTS_SETTING, ...COPILOT_SETTINGS].map(
  (s) => s.key,
);

/** Structural equality for JSON-like values (object key order is ignored). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a).filter((k) => a[k] !== undefined);
    const bKeys = Object.keys(b).filter((k) => b[k] !== undefined);
    if (aKeys.length !== bKeys.length) {
      return false;
    }
    return aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

/** Deep copy of a JSON-like value; detaches values from VS Code's frozen config proxies. */
export function cloneJson<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}
