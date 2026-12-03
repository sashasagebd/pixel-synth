/** Is the key event's target somewhere the user types (where keys belong to the field)? */
export const isTextField = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName))

const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file'])

/**
 * Narrower than isTextField: only where Ctrl+Z means "undo my typing". A
 * dropdown (like a window's track picker) keeps focus after a choice, but
 * has no undo of its own, so it mustn't swallow the project's Ctrl+Z.
 */
export const typesText = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || el.tagName === 'TEXTAREA' || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)))
