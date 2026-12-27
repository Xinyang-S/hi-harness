using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using HH.Desktop.Windows;

internal static class Program
{
    private static void Check(bool ok, string reason)
    {
        if (!ok) throw new Exception(reason);
    }

    private static JsonElement Snapshot(params object[] activeWork)
    {
        var snapshot = JsonSerializer.SerializeToElement(new {
            cursor = "check", runningCount = activeWork.Length, queuedCount = 2,
            activeWork, items = Array.Empty<object>()
        });
        PetSnapshot.Validate(snapshot);
        return snapshot;
    }

    [STAThread]
    public static void Main()
    {
        var main = new { id = "t1", conversationId = "m", conversationPurpose = "main", title = "Main", state = "starting" };
        var side = new { id = "t2", conversationId = "s", conversationPurpose = "history", title = "A & B\n\u202e" + new string('x', 100), state = "running" };
        var goal = new { id = "t3", conversationId = "g", conversationPurpose = "goal", goalId = "weekly", title = "Review", state = "cancelling" };
        var old = new { id = "t4", title = "Legacy" };
        var broken = new { id = "t5", title = "Unusable", conversationId = "m", conversationPurpose = "goal" };
        var snapshot = Snapshot(main, side, goal, old, broken);
        var identity = "first";
        var preview = true;
        var requests = 0;
        var opens = new List<JsonElement>();
        TaskCompletionSource<JsonElement>? deferred = null;
        CancellationToken token = default;
        using var work = new TrayWorkMenu(k => k == "tray.workCounts" ? "{0} {1}" : k,
            () => identity, () => preview, (expected, cancel) => {
                Check(expected == identity, "request scope");
                requests++;
                token = cancel;
                return deferred?.Task ?? Task.FromResult(snapshot);
            }, (row, expected) => {
                Check(expected == identity, "navigation scope");
                opens.Add(row);
            });
        var items = work.DropDownItems;
        Check(requests == 0, "lazy");
        work.ReloadAsync().GetAwaiter().GetResult();
        Check(requests == 1 && items.Count == 6 && items[0].Text == "5 2", "snapshot counts");
        Check(items[1].Text!.Contains("workStarting") && items[3].Text!.Contains("workCancelling"), "turn states");
        var title = items[2].Text!;
        Check(title.Contains("A && B") && !title.Contains('\n') && !title.Contains('\u202e') && title.EndsWith("…"), "menu title");
        for (var index = 1; index <= 3; index++) items[index].PerformClick();
        Check(opens.Count == 3 && opens[0].GetProperty("conversationId").GetString() == "m"
            && opens[1].GetProperty("conversationPurpose").GetString() == "history"
            && opens[2].GetProperty("goalId").GetString() == "weekly", "destinations");
        Check(opens.All(row => !row.TryGetProperty("title", out _)), "no title in navigation");
        Check(!items[4].Enabled && !items[5].Enabled, "legacy and partial rows");
        identity = "second";
        items[2].PerformClick();
        Check(opens.Count == 3, "stale activation");
        preview = false;
        work.ReloadAsync().GetAwaiter().GetResult();
        Check(!items[2].Text!.Contains("A && B") && !items[3].Text!.Contains("Review"), "preview preference");
        deferred = new();
        var waiting = work.ReloadAsync();
        work.ResetWork();
        Check(token.IsCancellationRequested, "cancel read");
        deferred.SetResult(snapshot);
        while (!waiting.IsCompleted) Application.DoEvents();
        waiting.GetAwaiter().GetResult();
        Check(items.Count == 1 && !items[0].Enabled, "discard late read");
        deferred = new();
        deferred.SetException(new System.Net.Http.HttpRequestException("offline"));
        work.ReloadAsync().GetAwaiter().GetResult();
        Check(items.Count == 1 && items[0].Text == "tray.workUnavailable", "offline");
        deferred = null;
        snapshot = Snapshot(Enumerable.Repeat<object>(side, 12).ToArray());
        work.ReloadAsync().GetAwaiter().GetResult();
        Check(items.Count == 12 && !items[11].Enabled, "bounded");
        snapshot = Snapshot();
        work.ReloadAsync().GetAwaiter().GetResult();
        Check(items.Count == 1 && items[0].Text == "0 2", "empty");
    }
}
