/** Electron `<webview>` input event names to CDP Input parameters (pure, Node and client safe). */

export interface ElectronModifiers {
  modifiers?: readonly string[];
}

/** CDP Input modifier bitfield: Alt=1, Ctrl=2, Meta=4, Shift=8. */
export function cdpModifierMask(modifiers?: readonly string[]): number {
  if (!modifiers || modifiers.length === 0) return 0;
  let mask = 0;
  for (const modifier of modifiers) {
    switch (modifier.toLowerCase()) {
      case "alt":
      case "option":
        mask |= 1;
        break;
      case "control":
      case "ctrl":
        mask |= 2;
        break;
      case "meta":
      case "command":
      case "cmd":
      case "super":
      case "win":
        mask |= 4;
        break;
      case "shift":
        mask |= 8;
        break;
      default:
        break;
    }
  }
  return mask;
}

export function cdpButtonMask(button: "left" | "middle" | "right"): number {
  if (button === "left") return 1;
  if (button === "right") return 2;
  return 4;
}

interface NamedKey {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
}

const NAMED_KEYS: Record<string, NamedKey> = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  Return: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Esc: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Del: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Insert: { key: "Insert", code: "Insert", windowsVirtualKeyCode: 45 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32 },
  Minus: { key: "-", code: "Minus", windowsVirtualKeyCode: 189 },
  Equal: { key: "=", code: "Equal", windowsVirtualKeyCode: 187 },
  Comma: { key: ",", code: "Comma", windowsVirtualKeyCode: 188 },
  Period: { key: ".", code: "Period", windowsVirtualKeyCode: 190 },
  Slash: { key: "/", code: "Slash", windowsVirtualKeyCode: 191 },
  Semicolon: { key: ";", code: "Semicolon", windowsVirtualKeyCode: 186 },
  Quote: { key: "'", code: "Quote", windowsVirtualKeyCode: 222 },
  BracketLeft: { key: "[", code: "BracketLeft", windowsVirtualKeyCode: 219 },
  BracketRight: { key: "]", code: "BracketRight", windowsVirtualKeyCode: 221 },
  Backslash: { key: "\\", code: "Backslash", windowsVirtualKeyCode: 220 },
  Backquote: { key: "`", code: "Backquote", windowsVirtualKeyCode: 192 },
  Capslock: { key: "CapsLock", code: "CapsLock", windowsVirtualKeyCode: 20 },
};
for (let index = 1; index <= 24; index += 1) {
  NAMED_KEYS[`F${index}`] = { key: `F${index}`, code: `F${index}`, windowsVirtualKeyCode: 111 + index };
}

const SHIFTED_KEYS: Record<string, string> = {
  "1": "!",
  "2": "@",
  "3": "#",
  "4": "$",
  "5": "%",
  "6": "^",
  "7": "&",
  "8": "*",
  "9": "(",
  "0": ")",
  "-": "_",
  "=": "+",
  "[": "{",
  "]": "}",
  "\\": "|",
  ";": ":",
  "'": "\"",
  ",": "<",
  ".": ">",
  "/": "?",
  "`": "~",
};

/** Describe one Electron keyCode (as sent through `webview.sendInputEvent`) for CDP. */
export function electronKeyDescriptor(keyCode: string, modifiers?: readonly string[]): NamedKey {
  const named = NAMED_KEYS[keyCode];
  if (named !== undefined) {
    const shifted = (cdpModifierMask(modifiers) & 8) !== 0;
    if (shifted && SHIFTED_KEYS[named.key] !== undefined) {
      return { key: SHIFTED_KEYS[named.key]!, code: named.code, windowsVirtualKeyCode: named.windowsVirtualKeyCode };
    }
    if (shifted && /^[a-z]$/.test(named.key)) {
      return { key: named.key.toUpperCase(), code: named.code, windowsVirtualKeyCode: named.windowsVirtualKeyCode };
    }
    return named;
  }
  if (keyCode.length === 1) {
    const shifted = (cdpModifierMask(modifiers) & 8) !== 0;
    if (/[a-zA-Z]/.test(keyCode)) {
      const upper = keyCode.toUpperCase();
      const key = shifted ? upper : keyCode.toLowerCase();
      return { key, code: `Key${upper}`, windowsVirtualKeyCode: upper.charCodeAt(0) };
    }
    if (/[0-9]/.test(keyCode)) {
      const key = shifted ? SHIFTED_KEYS[keyCode] ?? keyCode : keyCode;
      return { key, code: `Digit${keyCode}`, windowsVirtualKeyCode: keyCode.charCodeAt(0) };
    }
  }
  return { key: keyCode, code: keyCode, windowsVirtualKeyCode: keyCode.length === 1 ? keyCode.toUpperCase().charCodeAt(0) : 0 };
}
