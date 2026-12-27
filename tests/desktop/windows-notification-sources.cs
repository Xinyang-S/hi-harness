using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using HH.Desktop.Windows;

var catalog = new WindowsNotificationAppCatalog("HH.Fixture");
var selected = new HashSet<string>();
catalog.Add("example.desktop", "Team Chat");
catalog.Add("example.package!App", "Team Chat");
catalog.Add("hh.fixture!App", "Self");
catalog.Add(" ", "No ID");
var installed = catalog.Ordered(selected).ToArray();
if (installed.Length != 2 || installed.Any(app => !app.Matches("CHAT")) ||
    installed.Single(app => app.Matches("DESKTOP")).Id != "example.desktop")
    throw new Exception("Installed apps should be searchable by name or ID without any visible toasts");

// A toast can have a different display name. A saved source may no longer be installed.
catalog.Add("example.desktop", "Team Chat (work)");
catalog.Add("example.saved", "Zebra");
selected.Add("example.saved");
var merged = catalog.Ordered(selected).ToArray();
if (merged.Length != 3 || merged[0].Id != "example.saved" ||
    merged.Single(app => app.Id == "example.desktop").Name != "Team Chat (work)")
    throw new Exception("Sources should merge by exact ID and keep saved selections first");

static void Check(bool passed)
{
    if (!passed) throw new Exception("Unexpected Windows notification filter decision");
}

Check(NotificationFilter.TryBuild(false, "  \n", "", out var none) && none == null);
Check(!NotificationFilter.TryBuild(false, string.Join("\n", Enumerable.Repeat("one", 9)), "", out _));
Check(!NotificationFilter.TryBuild(true, "", new string('x', 81), out _));
Check(NotificationFilter.TryBuild(true, " Release \r\n 部署 \n", "draft", out var only));
Check(only == new NotificationFilter(true, "Release\n部署", "draft"));
var time = DateTimeOffset.UtcNow;
var limited = new WindowsNotificationSource("Team", time, only);
static string UnexpectedBody() => throw new Exception("Body read in title-only mode");
Check(limited.Project("RELEASE", UnexpectedBody) == ("RELEASE", ""));
Check(limited.Project("部署成功", UnexpectedBody) == ("部署成功", ""));
Check(limited.Project("Release draft", UnexpectedBody) == null);
Check(limited.Project("Other", () => "Release") == null);
Check(new WindowsNotificationSource("Team", time, new(true, "", "")).Project(" ", UnexpectedBody) == null);
Check(NotificationFilter.TryBuild(false, "API.*", "private", out var filtered));
var both = limited with { Filter = filtered };
Check(both.Project("API", () => "feedback") == null);
Check(both.Project("Team", () => "API.* is literal") != null);
Check(both.Project("API.*", () => "PRIVATE") == null);
Check(both.Project("Team", () => new string('x', 8192) + "API.*") == null);

// Original on-disk records have no Filter property.
var original = JsonSerializer.Deserialize<WindowsNotificationLedger>("""
    {"Apps":{"a":{"Name":"Alpha","Since":"2026-01-01T00:00:00Z"},
    "b":{"Name":"Beta","Since":"2026-01-02T00:00:00Z"}},
    "Pending":{},"Seen":["old"]}
    """)!;
Check(original.Apps["a"].Filter == null);
Check(original.Apps["a"].Project("Team", () => "full") == ("Team", "full"));
original.Pending.Add("first", new("first", "a", "Alpha", "now", "title", "", "private"));
original.Pending.Add("second", new("second", "b", "Beta", "now", "title", "", "keep"));
var updated = original.Configure([new("a", "Alpha", only), new("b", "Renamed", null)], time);
Check(updated.Apps["a"].Since == time && updated.Apps["b"].Since == original.Apps["b"].Since);
Check(updated.Apps["b"].Name == "Renamed" && updated.Pending.Keys.SequenceEqual(["second"]));
Check(original.Pending.Count == 2 && updated.Seen.Contains("old"));
var reopened = JsonSerializer.Deserialize<WindowsNotificationLedger>(JsonSerializer.Serialize(updated))!;
Check(reopened.Apps["a"].Filter == only);
var later = time.AddHours(1);
var retained = reopened.Configure([new("a", "Alpha", only)], later);
Check(retained.Pending.Count == 0 && retained.Apps["a"].Since == time);
Check(retained.Configure([new("a", "Alpha", null)], later).Apps["a"].Since == later);
