// Removes what could identify a chat or a person from a line of tool output, so the live check's output is safe to
// paste into a public issue: quoted names, links, @usernames, and ids (any number with 5 or more digits).
export function redact(text) {
  return String(text)
    .split("\n")[0]
    .replace(/"[^"]*"/g, '"…"')
    .replace(/(?:https?:\/\/|\b(?:t|telegram)\.me\/)\S+/gi, "<link>")
    .replace(/@[A-Za-z0-9_]{3,}/g, "@…")
    .replace(/-?\d{5,}/g, "<id>");
}
