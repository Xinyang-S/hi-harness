using System;
using System.Collections.Generic;
using System.Linq;

namespace HH.Desktop.Windows;

internal sealed record NotificationFilter(bool TitleOnly, string Include, string Exclude)
{
    private static string[] Phrases(string value) => value.Split(new[] { '\r', '\n' },
        StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);

    internal static bool TryBuild(bool titleOnly, string include, string exclude, out NotificationFilter? result)
    {
        result = null;
        var required = Phrases(include);
        var blocked = Phrases(exclude);
        if (required.Length > 8 || blocked.Length > 8 || required.Concat(blocked).Any(s => s.Length > 80))
            return false;
        if (titleOnly || required.Length + blocked.Length > 0)
            result = new(titleOnly, string.Join("\n", required), string.Join("\n", blocked));
        return true;
    }

    // Title-only rules never inspect the body, including when matching phrases.
    internal bool Allows(string title, string body)
    {
        if (TitleOnly && string.IsNullOrWhiteSpace(title)) return false;
        bool Matches(string phrase) => title.Contains(phrase, StringComparison.OrdinalIgnoreCase) ||
            (!TitleOnly && body.Contains(phrase, StringComparison.OrdinalIgnoreCase));
        return !Phrases(Exclude).Any(Matches) && (Include.Length == 0 || Phrases(Include).Any(Matches));
    }
}

internal sealed record NotificationSelection(string Id, string Name, NotificationFilter? Filter);
internal sealed record WindowsNotificationSource(string Name, DateTimeOffset Since, NotificationFilter? Filter = null)
{
    internal (string Title, string Body)? Project(string? first, Func<string> remaining)
    {
        static string Limit(string value, int max) => value[..Math.Min(value.Length, max)];
        var title = Limit(first ?? "", 4096);
        var body = Filter?.TitleOnly == true ? "" : Limit(remaining(), 8192);
        if (Filter != null && !Filter.Allows(title, body)) return null;
        return (title, body);
    }
}

internal sealed record WindowsNotificationPreview(string id, string appId, string appName, string timestamp,
    string title, string subtitle, string text);

internal sealed record WindowsNotificationLedger(Dictionary<string, WindowsNotificationSource> Apps,
    Dictionary<string, WindowsNotificationPreview> Pending, HashSet<string> Seen)
{
    internal WindowsNotificationLedger Configure(NotificationSelection[] selection, DateTimeOffset now)
    {
        var sources = new Dictionary<string, WindowsNotificationSource>();
        var unchanged = new HashSet<string>();
        foreach (var app in selection)
        {
            if (Apps.TryGetValue(app.Id, out var previous) && previous.Filter == app.Filter)
            {
                sources.Add(app.Id, previous with { Name = app.Name });
                unchanged.Add(app.Id);
            }
            else sources.Add(app.Id, new(app.Name, now, app.Filter));
        }
        // Changing the policy starts a new collection interval. Never replay an old preview under it.
        return this with { Apps = sources, Pending = Pending.Where(p => unchanged.Contains(p.Value.appId)).ToDictionary() };
    }
}
