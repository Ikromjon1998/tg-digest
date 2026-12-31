# Disclaimer

**In short:** tg-digest is free, unofficial software. It runs on your own computer, with your own Telegram account, your own Telegram API key and the AI assistant you choose. You use it at your own risk, and you are responsible for how you use it.

## No warranty, limited liability

tg-digest is provided "as is", without warranty of any kind, under the [MIT License](LICENSE). It can contain bugs, can stop working when Telegram or your AI client changes, and can be wrong. The same goes for the summaries, reports and suggestions your AI assistant writes from its output: check anything important yourself before you act on it.

The authors and contributors are not liable for any damage that results from using tg-digest, for example lost messages or chats, chats you left, or restrictions on your Telegram account. This does not limit liability for intent or gross negligence, for injury to life, body or health, or in any other case where the law does not allow liability to be limited.

## Not affiliated with Telegram or Anthropic

tg-digest is an independent open-source project. Telegram and Anthropic do not make, endorse or support it. "Telegram" and "Claude" are trademarks of their owners and are used here only to say what tg-digest works with.

## Your data

- tg-digest runs on your computer. Its authors run no server, collect no analytics and never receive your data.
- Your Telegram login and settings are saved only on your computer. [SECURITY.md](SECURITY.md) explains where, and how they are protected.
- Nothing is shared through MCP until you accept the notice that `login` and `consent` show. `consent --revoke` stops sharing immediately, and `logout` ends the Telegram login.
- The assistant can list all chat names and unread counts by default. With `privacy on`, MCP shows only readable chats and allowed folder names. Messages in readable chats can still mention other people. Run `permissions` in your own terminal to check what you share. An agent with shell or file access can act outside MCP, even with terminal confirmation prompts enabled.
- When you ask your AI assistant about your chats, tg-digest gives it what it needs from the chats you allowed, including messages written by other people. It never reads channel posts or bot chats: Telegram requires apps that open them to show its sponsored messages, which an AI assistant can't do reliably. From then on your AI provider handles that data under its own terms and privacy policy (for Claude: [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy)). tg-digest has no control over it.

## Your responsibilities

By using tg-digest you accept that you are responsible for:

1. **Following Telegram's terms.** You create your own `api_id`, so you accept Telegram's [Terms of Service](https://telegram.org/tos) and [API Terms of Service](https://core.telegram.org/api/terms) yourself. Section 2.1 requires every app to have its own `api_id`; tg-digest doesn't ship a shared one, so each user creates their own. That is a design choice, not a legal shield for you or for the authors. Telegram can restrict or ban accounts and apps that break its terms.
2. **How Telegram data meets AI.** Section 1.5 of Telegram's API terms and its [Terms of Service for Content Licensing](https://telegram.org/tos/content-licensing) prohibit using data from Telegram for AI, including deploying AI models, not only training them. The content-licensing terms allow exceptions only when every user involved explicitly agrees, so your own agreement is not enough. Read literally, these clauses can cover what tg-digest does: it gives messages from your chats to an AI model. Telegram has not said whether they do. If Telegram treats it as a breach, it can notify the account responsible for the app and cut off its API access after 10 days, and it bans accounts that misuse the API. Decide for yourself whether to accept that risk. A local model keeps your messages on your computer, but the terms read the same. Turn off model training on your chats in the AI app you use: in Claude, Settings → Privacy → **Help Improve Claude**; in ChatGPT and Codex, Settings → Data controls → **Improve the model for everyone**; in Gemini CLI, run `/privacy`.
3. **Other people's privacy.** Your chats contain messages, names and phone numbers of other people. Use tg-digest for your own personal reading. If you use it for work or anything beyond personal use, data-protection law such as the GDPR may apply to you, and it is up to you to make sure you may pass those messages to an AI provider.
4. **What you approve.** The tools that change your Telegram account (mark as read, archive, mute, folders, leave chats, send digests) are off by default. Review permissions and delivery settings before you enable them in the terminal. Keep tool approval on for leaving chats, especially if your client can't show a separate confirmation dialog. To rejoin a private group you left, you need a new invite. If digests go to a chat other people can read, they see everything in them, including messages from your other chats. Privacy mode doesn't change the destination.
5. **What you do with the results.** AI summaries can miss things or be wrong, and messages in your chats can try to trick the assistant (prompt injection). The safeguards described in [SECURITY.md](SECURITY.md) reduce that risk but can't remove it.

## Support

tg-digest is maintained in spare time. There is no promise of support, fixes, updates or response times, and the project can change or stop at any time. Bug reports are welcome. If you need a feature or a fix, the fastest way to get it is to build it and open a pull request: see [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Concerns

If you represent Telegram or another rights holder and believe tg-digest breaks your terms or rights, please open an issue or write to ikromjon98.98@icloud.com. You'll get an answer, and problems will be fixed promptly.

## Not legal advice

This page explains how tg-digest works and what you are responsible for. It is not legal advice. If you are unsure whether your use is allowed, ask a lawyer.
