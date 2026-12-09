export const shortcutActions = Object.freeze([
  'playPause', 'previous', 'next', 'seekBackward', 'seekForward',
  'volumeUp', 'volumeDown', 'favorite', 'queue',
]);

const binding = code => Object.freeze({ code, ctrl: false, alt: false, shift: false, meta: false });
export const defaultShortcuts = Object.freeze(Object.fromEntries(shortcutActions.map(action => [action,
  action === 'playPause' ? binding('Space') : action === 'seekBackward' ? binding('ArrowLeft') :
    action === 'seekForward' ? binding('ArrowRight') : null,
])));

const codePattern = /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|Space|Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Enter|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|Numpad(?:Add|Subtract|Multiply|Divide|Decimal|Enter))$/;
const modifiers = ['ctrl', 'alt', 'shift', 'meta'];
const reservedCommandKeys = new Set('QWRLTNPCVXAZFKSO'.split('').map(letter => 'Key' + letter));
const reservedFunctionKeys = new Set(['F1', 'F3', 'F5', 'F6', 'F7', 'F10', 'F11', 'F12']);

function normalizeBinding(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.code !== 'string' ||
      !codePattern.test(value.code) || modifiers.some(key => value[key] !== undefined && typeof value[key] !== 'boolean')) return null;
  const result = { code: value.code, ...Object.fromEntries(modifiers.map(key => [key, value[key] === true])) };
  // Preserve browser/OS commands, focus navigation and the app's search shortcut.
  if (['Enter', 'NumpadEnter'].includes(result.code) || (result.ctrl || result.meta) && reservedCommandKeys.has(result.code) ||
      result.alt && result.code === 'F4' || result.ctrl && result.alt && result.code === 'Delete' ||
      result.meta && result.code === 'Space' || result.ctrl && result.code === 'Space' ||
      !result.ctrl && !result.alt && !result.meta && reservedFunctionKeys.has(result.code)) return null;
  return result;
}

export function normalizeShortcuts(saved) {
  const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const seen = new Set();
  return Object.fromEntries(shortcutActions.map(action => {
    const value = normalizeBinding(Object.hasOwn(source, action) ? source[action] : defaultShortcuts[action]);
    const identity = value && JSON.stringify(value);
    if (!value || seen.has(identity)) return [action, null];
    seen.add(identity);
    return [action, value];
  }));
}

export function shortcutFromEvent(event) {
  if (!event || event.isComposing || ['Dead', 'Process', 'Unidentified'].includes(event.key) ||
      event.getModifierState?.('AltGraph')) return null;
  return normalizeBinding({ code: event.code, ctrl: event.ctrlKey, alt: event.altKey,
    shift: event.shiftKey, meta: event.metaKey });
}

export function shortcutLabel(value) {
  const valid = normalizeBinding(value);
  if (!valid) return '';
  const names = { Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
    Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/' };
  const key = names[valid.code] || valid.code.replace(/^(?:Key|Digit)/, '');
  return [valid.ctrl && 'Ctrl', valid.alt && 'Alt', valid.shift && 'Shift', valid.meta && 'Meta', key].filter(Boolean).join(' + ');
}
