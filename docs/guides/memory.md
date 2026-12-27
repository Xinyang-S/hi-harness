# Memory and history

When you return to a release, the right place to look depends on what you want to recover.

| What you remember               | Where to look                      | Example                        |
| ------------------------------- | ---------------------------------- | ------------------------------ |
| Something you said              | The conversation where you said it | “Use the Friday build record.” |
| A result the assistant recorded | **Progress** in the goal           | “One release check remains.”   |
| A reusable fact or preference   | The memory library                 | “List remaining checks first.” |

## Find a saved preference

Open **Memory**, choose **Memory library**, and search for a distinctive part of the title. In this example, find **Friday release updates**. Open the entry and check its text, type and scope before assuming it applies to another goal.

![The memory library shows a Friday release updates preference about listing remaining checks first.](../assets/memory/example.png)

_The entry describes how to present future updates. The release’s current checklist lives in its goal._

## Set a reply language

A new assistant starts with an `AGENT.md` persona in the app display language, with English as the fallback. Later edits follow your communication habits. For example, with an English interface, say “Please use Simplified Chinese from now on” to get Chinese replies and newly generated Tasks. Changing the display language preserves your existing persona.

## Sync work from selected Codex chats

On a private, single-owner Desktop Runtime, open **Memory → Sync → Choose a chat**. Choose a Codex profile, browse its chats and review the exact thread. A review expires after five minutes. If the chat changes before confirmation, review it again. Confirm **Authorize this chat and enable sync** for each thread you want to follow. The limit is eight per assistant.

Sync starts off. By default it processes new or edited user messages. Select **Also process the existing user messages** to include older text. The reader opens the chosen conversation to identify changes. Only user text is submitted to the configured memory model, which may be remote and incur charges. Keep sensitive conversations out of sync. Assistant answers and tool results are excluded. The memory library retains the usual evidence and applies its regular extraction and merging rules. Processed message counts do not indicate how many memories were created.

The Runtime checks a due chat during its regular background sweep, normally every 15 minutes per chat. Each pass processes at most eight message versions. Rules keep the profile, thread ID, display title and message fingerprints for the next check. A thread title may contain a preview of the first message. Turning Memory off or pausing background work stops automatic checks. Failed checks can retry. A changed source identity pauses the rule for review. Threads over 2,048 user messages, 4 million text units in total or 32,000 in one message are excluded. Limits use UTF-16 code units.

Use **Refresh status** to see progress. **Pause** keeps the checkpoint, so **Resume** can catch up. **Revoke** removes just that chat's rule and checkpoint. In-flight model requests may finish. Revoking a rule or deleting a chat leaves saved memories in place. Review, edit or forget individual memories in the library.

## Change a memory from chat

With Memory enabled, you can ask the assistant in main chat or a side chat to save, correct, or forget an entry in its local memory library. For example, say “Remember that my release updates should start with open checks.” Later, say “Change my release update preference to list blockers first” or “Forget my release update preference.” If several saved entries match, specify which one you mean.

Open **Memory → Memory library** to see the result. Forgetting a saved entry removes it from the library and recall.

## When new information answers an earlier question

With local Memory and event processing enabled, a new message from a connected source can help Main answer an earlier question or suggest a next step for a meeting decision. For example, if your interview plan was waiting for an interpreter, a confirmed time slot can make a shorter pilot possible. You do not need a new Goal.

You can also tell Main how you check a recurring report. For example, “For Harbor bids, always include required first-year fees.” If a new Harbor quote reverses which supplier costs less, Main can privately show the comparison. A routine result or a quote with missing figures should stay quiet.

Main checks a limited set of direct questions, saved checks and confirmed event notes from the last two weeks. Matching context may go to the configured model for routing and a private reply. A shared topic alone is insufficient. The usual notification review still applies. This feature does not poll for news, book a slot, create a document or post to a group.

## See which memories were recalled

When Main chat adds memories to a reply's context, **Memories in context** appears below the reply with the entry count. Expand it to see titles and excerpts. **Local memory** comes from the connected Runtime's memory store. **Remote memory** comes from a connected memory backend. Memories already injected in the same conversation are deduplicated within a sliding window (recent 6 turns and 30 minutes) across restarts and session changes, and become eligible again once the window expires, the memory content changes, or the conversation context compacts.

If you change a local memory from “paid accounts” to “all accounts” and then back to “paid accounts”, the earlier wording can appear again as soon as the correction is relevant. Saving the same wording again does not reset the window.

An arrow marks entries you can open in the memory library. If a detail fails to load, select **Retry** in the dialog to reload it.

## Get suggestions from recent memories

With Memory enabled, **Ideas → Suggested for you** can show up to two follow-ups based on memories that changed in the past seven days. If fewer than three eligible memories are available, the app skips generation and can check again on a later refresh that day, after at least a minute. If generation fails or returns no suggestions, the app does not try the model again that day.

## Review what is stored

Open an entry to inspect details and available sources. Use the conversation history when you need the original exchange. A model reply does not by itself establish that a new memory entry was saved. For sensitive material, also check which model provider is selected: locally stored records and content sent to a provider are separate concerns.
