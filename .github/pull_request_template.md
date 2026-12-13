## What this changes

<!-- What and why, in a few sentences. Link the issue if there is one, e.g. "Closes #12". -->

## Checklist

- [ ] `npm run check` passes (type check, tests, plugin validation).
- [ ] The change keeps the [rules that must not break](../AGENTS.md#rules-that-must-not-break): read-only by default, allowed chats only, no channel posts or bot chats, consent first.
- [ ] If I changed anything in `src/`, I rebuilt and committed `dist/` (`npm run build`).
- [ ] Every commit is signed off (`git commit -s`), certifying the [Developer Certificate of Origin](https://developercertificate.org).
- [ ] No personal data, real chat content, api_hash or session strings in the code, tests or this description.
- [ ] User-visible changes have a line in `CHANGELOG.md`.
