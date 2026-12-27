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

## Stop following

Remove a single document to narrow collection. Disconnect the connector to stop collection for this assistant. To remove the account authorization as well, use the separate revoke action. Other assistants sharing that authorization may need to reconnect.

## Filter Windows notifications before sharing

In **Settings → Connections**, open **Windows notifications** and choose **Choose apps** or **Manage apps**. Select an app, then choose **Filter** beside it.

- Choose **Share only the title** to leave out later text fields. Some apps put a full message in the first field. With this option only the first field is checked for phrases.
- Add one phrase per line. For example, require `release` or `deployment` on separate lines and skip `draft`. A skip match wins. An empty required list allows any notification that passes the skip rules. Matching uses literal text and ignores case.
- Type a sample title and optional body on separate lines in **Local test**. It stays in the editor. Choose **Apply**, then save the app list. To remove a filter, choose **Reset**, apply it and save again.

Until you save, existing rules continue to run. A changed filter starts with new notifications and drops unsent previews for that app. Earlier events stay in the assistant. Rules are local to this Windows installation and assistant.

## Find information and follow up in Feishu

After connecting, ask your assistant to find the project chat, check the latest release date and read a linked document. You can give it a Docx or Wiki document link without following the document first.

Open **Tool permissions** in the Feishu connection details. Enable document search, message sending, mail reading and sync, or email sending separately. If prompted, authorize the same work account in Feishu. Mail requires an active Feishu mailbox. New arrivals appear in Events from the time you enable sync. Search by keyword for older mail.

Specify the recipient and content when asking the assistant to send a message or email. If delivery is uncertain, check the conversation or Sent folder before trying again. Turning off a switch affects only the current assistant.
