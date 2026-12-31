# Contributing

Thanks for helping! Bug reports, ideas, docs and code are all welcome, small ones too.

## How this project works

- tg-digest is a free project maintained in spare time. There's no promised response time, and not every idea will be built or merged.
- **Changes come from the people who need them.** If you want a feature or a fix, the fastest way to get it is to build it and open a pull request. For anything bigger than a small fix, open an issue first, so we can agree on the approach before you spend time on it.
- The maintainer decides what gets merged and may edit, close or lock any issue or pull request.
- Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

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
| `config.ts` | Settings, the saved login and the consent notice |
| `permissions.ts` | The `permissions` report and the terminal confirmation of new permissions |
| `language.ts` | The answer language: only a known language code is saved |
| `access.ts`, `format.ts`, `time.ts`, `deliver.ts` | Pure logic for access, formatting, time and digest delivery |

Skills live in `skills/`. Tests are in `test/`, and `test/fake-client.ts` is the fake account.

## Ground rules

- **Safe by default.** Read-only unless the user turned on `write_tools`. Open an issue to discuss before adding anything that sends messages, deletes data or widens access.
- **Ask the person, not the model.** Anything that widens what Claude can read or changes Telegram in a hard-to-undo way goes through the `askUser` confirmation in `tools.ts`. Terminal commands that grant a permission go through `changePermissions` in `permissions.ts`.
- **Every tool** has a zod input schema, MCP annotations (`readOnlyHint` / `destructiveHint`), and tests against the fake account.
- **Rebuild and commit `dist/`** with your change (`npm run build`). CI fails if the bundle doesn't match the source.
- **`npm run check` passes** before you open a pull request, and user-visible changes get a line in `CHANGELOG.md`.
- Stay within [Telegram's API terms](https://core.telegram.org/api/terms).

## Sign off your commits (DCO)

Every commit in a pull request needs a sign-off line at the end of its message:

```
Signed-off-by: Your Name <you@example.com>
```

`git commit -s` adds it for you, and GitHub's web editor adds it too. With it you certify the [Developer Certificate of Origin](https://developercertificate.org): that you wrote the change, or otherwise have the right to submit it under this project's license. A check runs on every pull request. If it fails, add the missing sign-offs and push again:

```
git commit --amend --signoff --no-edit   # the last commit
git rebase --signoff HEAD~3              # or the last 3 commits
git push --force-with-lease
```

## Code written with AI tools

Welcome, under the same rules as any other code: you are responsible for what you submit. Codex, Claude Code and Gemini CLI pick up [AGENTS.md](AGENTS.md) in this repository, which explains the layout, the commands and the rules that must not break. Read and test it, make sure it doesn't copy code under an incompatible license, and only sign off what you can stand behind.

## Privacy

Never post personal data in issues, pull requests, tests or screenshots: names, phone numbers, usernames or message text from real chats, your api_id or api_hash, or anything from `session.txt` (it gives full access to a Telegram account). Use made-up data, the way `test/fake-client.ts` does.

## Ideas we'd love help with

- **Local AI.** Make digests fully offline with a local model. tg-digest is a standard MCP server, so apps that run local models and speak MCP can already use it. A tested guide for those, or a built-in `digest --local` command using Ollama, would be great.
- **QR-code login**, so no login code has to be typed.
- **Windows:** restrict access to the session file with ACLs.
- A tool for **"everything from the last 24 hours"**, including chats already read.
- **Daily digests without the desktop app:** a cron or launchd recipe, or a built-in command that also works with a local model.
- **Translations** of the skills and docs.
- **Integration tests** against Telegram's test servers.

## License

tg-digest is licensed under the [MIT License](LICENSE). You keep the copyright to your contributions, and by opening a pull request you license them under MIT. Don't add code or dependencies under licenses that conflict with MIT, such as the GPL: dependencies are bundled into `dist/tg-digest.js`, so they need a permissive license (MIT, ISC, BSD, Apache-2.0 or similar).
