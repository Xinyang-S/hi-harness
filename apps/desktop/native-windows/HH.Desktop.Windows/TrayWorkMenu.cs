using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace HH.Desktop.Windows;

// Read on demand, independently of the feed that can claim notifications.
internal sealed class TrayWorkMenu : ToolStripMenuItem
{
    private const int Limit = 10;
    private readonly Func<string, string> text;
    private readonly Func<string?> identity;
    private readonly Func<bool> previews;
    private readonly Func<string, CancellationToken, Task<JsonElement>> read;
    private readonly Action<JsonElement, string> open;
    private CancellationTokenSource? pending;

    internal TrayWorkMenu(Func<string, string> text, Func<string?> identity, Func<bool> previews,
        Func<string, CancellationToken, Task<JsonElement>> read, Action<JsonElement, string> open)
    {
        this.text = text;
        this.identity = identity;
        this.previews = previews;
        this.read = read;
        this.open = open;
        Name = "tray.work";
        ResetWork();
        DropDownOpening += async (_, _) => await ReloadAsync();
        DropDownClosed += (_, _) => CancelRead();
    }

    private void CancelRead()
    {
        var previous = pending;
        pending = null;
        previous?.Cancel();
    }

    internal void ResetWork()
    {
        if (IsDisposed) return;
        CancelRead();
        Text = text("tray.work");
        Replace([Hint("tray.workLoading")]);
    }

    private ToolStripMenuItem Hint(string key) => new(text(key)) { Enabled = false };

    private void Replace(List<ToolStripMenuItem> next)
    {
        // Leave a row present during the swap so the popup stays open.
        var previous = DropDownItems.Cast<ToolStripItem>().ToArray();
        DropDown.SuspendLayout();
        try {
            foreach (var row in next) DropDownItems.Add(row);
            foreach (var row in previous) row.Dispose();
        }
        finally { DropDown.ResumeLayout(true); }
    }

    internal async Task ReloadAsync()
    {
        ResetWork();
        if (identity() is not { Length: > 0 } expected) {
            Replace([Hint("tray.workUnavailable")]);
            return;
        }
        using var request = new CancellationTokenSource();
        pending = request;
        try {
            var snapshot = await read(expected, request.Token);
            if (request != pending || IsDisposed) return;
            if (identity() != expected) {
                Replace([Hint("tray.workUnavailable")]);
                return;
            }
            var running = snapshot.GetProperty("runningCount").GetInt32();
            var queued = snapshot.GetProperty("queuedCount").GetInt32();
            var rows = new List<ToolStripMenuItem> {
                new(string.Format(text("tray.workCounts"), running, queued)) { Enabled = false }
            };
            var work = snapshot.GetProperty("activeWork");
            foreach (var item in work.EnumerateArray().Take(Limit))
                rows.Add(Row(item, rows.Count, expected));
            if (work.GetArrayLength() > Limit)
                rows.Add(new(string.Format(text("tray.workRemaining"), work.GetArrayLength() - Limit)) { Enabled = false });
            if (running > work.GetArrayLength()) rows.Add(Hint("tray.workMissing"));
            Replace(rows);
        }
        catch (Exception error) when (error is OperationCanceledException or HttpRequestException or IOException
            or JsonException or InvalidDataException or UnauthorizedAccessException or InvalidOperationException) {
            if (request == pending && !IsDisposed) Replace([Hint("tray.workUnavailable")]);
        }
        finally { if (request == pending) pending = null; }
    }

    private ToolStripMenuItem Row(JsonElement row, int number, string expected)
    {
        string? Field(string name) => row.TryGetProperty(name, out var value) ? PetJson.ReadString(value) : null;
        var purpose = Field("conversationPurpose");
        var conversation = Field("conversationId");
        var goal = Field("goalId");
        var source = purpose switch {
            "main" => text("tray.workMain"),
            "history" => text("tray.workSide"),
            "goal" => text("tray.workGoal"),
            _ => text("tray.workLegacy")
        };
        var state = Field("state") switch {
            "starting" => text("tray.workStarting"),
            "cancelling" => text("tray.workCancelling"),
            _ => text("tray.workRunning")
        };
        var title = previews() && purpose is "goal" or "history" ? MenuTitle(Field("title") ?? "") : "";
        var label = $"{number}. {source} · {state}" + (title.Length > 0 ? " · " + title : "");
        bool navigable = ValidId(conversation) && (purpose switch {
            "goal" => ValidId(goal),
            "main" or "history" => goal == null,
            _ => false
        });
        var item = new ToolStripMenuItem(label) { Enabled = navigable };
        if (!navigable) return item;
        // Keep only the navigation fields in the callback. Never retain the entire attention response.
        var destination = JsonSerializer.SerializeToElement(new {
            conversationId = conversation,
            conversationPurpose = purpose == "history" ? "history" : null,
            goalId = goal
        });
        item.Click += (_, _) => {
            if (!IsDisposed && !item.IsDisposed && expected == identity()) open(destination, expected);
        };
        return item;
    }

    private static bool ValidId(string? value) => value is { Length: > 0 and <= 160 }
        && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    private static string MenuTitle(string title)
    {
        var label = new StringBuilder();
        foreach (var rune in title.EnumerateRunes()) {
            if (label.Length >= 46) { label.Append('…'); break; }
            if (Rune.GetUnicodeCategory(rune) == UnicodeCategory.Format) continue;
            label.Append(Rune.IsControl(rune) || Rune.IsWhiteSpace(rune) ? " " : rune.ToString());
        }
        return label.ToString().Trim().Replace("&", "&&");
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) CancelRead();
        base.Dispose(disposing);
    }
}
