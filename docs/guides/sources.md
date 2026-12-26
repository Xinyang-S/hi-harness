# Connect a message source

Follow one Feishu document and trace a change from the document to a goal. Use a document you own for the first trial.

## Connect the account

1. Open **Settings → Connections → Discover** and choose Feishu. On first connection, the desktop app prepares the required CLI.
2. Follow the instructions to create the Feishu app, return to the connector and complete authorization. Select the account that can read your test document. A workspace administrator may need to approve a permission.
3. Open Feishu under **My connections**. Choose **Follow a document** and paste a Docx, Wiki, or folder link. For a first test, use one Docx file.

![The Following list contains Friday release checklist and the Follow a document action.](../assets/sources/example.png)

_A document in Following is in the collection scope. The initial read establishes its baseline._

## Make a change you can recognize

After the first sync, add a distinct line to the document, for example “Installer checksum verified for Friday.” Wait for a later collection and inspect the incoming event in activity. Check both its source and the changed content. Following the document before making the edit makes the two states distinguishable.

## Check whether the change advances a goal

Open **Settings → Models** and check **Processing model** under **Event handling**. For new accounts, the default is **Use Main Chat model**. When that model is available, hi harness reviews incoming events every five minutes by default. You can change the interval. You can also choose **Use a dedicated model** or **Collect events only**. Upgrading keeps your previous choice.

Keep **Friday release** active and make a relevant edit. After the next review, open the goal’s **Conversation** and **Progress**. A recorded event may not call for a follow-up. See [A goal did not react](../troubleshooting/no-event.md).

To use Gemini, select **Use a dedicated model** under **Event handling** in Settings or during setup. Choose **Gemini Decisions** and enter a [Gemini API key](https://aistudio.google.com/apikey). This key is separate from the one used for chat. Keep the default model and endpoint unless you use a trusted proxy. **Test connection** sends a sample and uses a small amount of API quota. After you save, the service can send event context to that endpoint for routing and memory decisions.

### Manage event handling from a terminal

With the Runtime Service running, set `HH_URL` and `HH_API_TOKEN`. Set `HH_AGENT_ID` to select an assistant. Run `hh settings events get --json` to read its mode, interval and revision. The following example switches to collection only when the returned revision is `null`.

```sh
hh settings events set --mode collect --interval-minutes 15 --revision new --json
```

For saved settings, replace `new` with the returned revision number. If another client has saved a change, read the settings again before retrying. Choose `main` for the Main Chat model, `dedicated` for a configured decision model or `collect` to collect events without evaluating them. The interval can be 5, 15, 30 or 60 minutes. The command prints JSON by default and exits with code 1 on failure.

## Stop following

Remove a single document to narrow collection. Disconnect the connector to stop collection for this assistant. To remove the account authorization as well, use the separate revoke action. Other assistants sharing that authorization may need to reconnect.

## Find information and follow up in Feishu

After connecting, ask your assistant to find the project chat, check the latest release date and read a linked document. You can give it a Docx or Wiki document link without following the document first.

Open **Tool permissions** in the Feishu connection details. Enable document search, message sending, mail reading and sync, or email sending separately. If prompted, authorize the same work account in Feishu. Mail requires an active Feishu mailbox. New arrivals appear in Events from the time you enable sync. Search by keyword for older mail.

Specify the recipient and content when asking the assistant to send a message or email. If delivery is uncertain, check the conversation or Sent folder before trying again. Turning off a switch affects only the current assistant.
