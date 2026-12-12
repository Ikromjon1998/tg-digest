# Contributing

Thanks for helping! Issues, ideas and pull requests are all welcome, small ones too.

## Getting started

```
git clone https://github.com/Ikromjon1998/tg-digest
cd tg-digest
npm install
npm test          # builds dist/ and runs the tests against a fake Telegram account: no login needed
npm run check     # type-check, tests, and `claude plugin validate .`
```

The code is in `src/`:

| File | What it does |
| --- | --- |
| `cli.ts` | Commands (login, consent, allow, …) and the server entry point |
| `tools.ts` | The MCP tools |
| `telegram.ts` | Telegram access, built on teleproto |
| `access.ts`, `format.ts`, `time.ts` | Pure logic for access, formatting and time |

Skills live in `skills/`. Tests are in `test/`, and `test/fake-client.ts` is the fake account.

## Ground rules

- **Safe by default.** Read-only unless the user turned on `write_tools`. Open an issue to discuss before adding anything that sends messages, deletes data or widens access.
- **Ask the person, not the model.** Anything that widens what Claude can read or changes Telegram in a hard-to-undo way goes through the `askUser` confirmation in `tools.ts`.
- **Every tool** has a zod input schema, MCP annotations (`readOnlyHint` / `destructiveHint`), and tests against the fake account.
- **Rebuild and commit `dist/`** with your change (`npm run build`). CI fails if the bundle doesn't match the source.
- **No secrets** in code, tests, issues or screenshots: api_hash, session strings, phone numbers.
- Stay within [Telegram's API terms](https://core.telegram.org/api/terms).

## Ideas we'd love help with

- **Local AI.** Make digests fully offline with a local model. tg-digest is a standard MCP server, so apps that run local models and speak MCP can already use it. A tested guide for those, or a built-in `digest --local` command using Ollama, would be great.
- **QR-code login**, so no login code has to be typed.
- **Windows:** restrict access to the session file with ACLs.
- A tool for **"everything from the last 24 hours"**, including chats already read.
- **Scheduled daily digests.**
- **Translations** of the skills and docs.
- **Integration tests** against Telegram's test servers.

## License

MIT. By contributing you agree that your contribution is licensed under it.
