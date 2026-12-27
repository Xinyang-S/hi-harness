using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace HH.Desktop.Windows;

// A user-requested local reminder is independent of the Runtime's output delivery protocol.
// Keep identifiers only. A fresh eligible poll must still contain the unread reply at show time.
internal sealed class PetFollowups
{
    private readonly record struct Reply(string Key, string Conversation, string Message, string? Request,
        int Offer, DateTimeOffset Created);
    private readonly Dictionary<Reply, DateTimeOffset> pending = new();
    private string? owner;
    internal int Count => pending.Count;

    private static Reply? Target(JsonElement item)
    {
        if (item.GetProperty("kind").GetString() != "result" ||
            item.GetProperty("requiresAction").GetBoolean() || PetSnapshot.Seen(item) ||
            !item.TryGetProperty("messageId", out var message) || message.GetString() is not { Length: > 0 } id ||
            item.GetProperty("conversationId").GetString() is not { Length: > 0 } conversation ||
            item.GetProperty("key").GetString() is not { Length: > 0 } key) return null;
        return new(key, conversation, id,
            item.TryGetProperty("outputRequestId", out var request) ? request.GetString() : null,
            item.TryGetProperty("outputOffer", out var offer) ? offer.GetInt32() : 0,
            item.GetProperty("createdAt").GetDateTimeOffset());
    }

    internal static bool CanSchedule(JsonElement item) => Target(item) != null;
    internal static bool Matches(JsonElement held, JsonElement current) =>
        Target(held) is { } target && Target(current) == target;

    internal DateTimeOffset? Scheduled(string identity, JsonElement item) =>
        owner == identity && Target(item) is { } target && pending.TryGetValue(target, out var due) ? due : null;

    internal void Change(string identity, JsonElement selected, JsonElement snapshot, Func<JsonElement, bool> seen,
        DateTimeOffset now, int? minutes)
    {
        if (owner != identity || Target(selected) is not { } target) return;
        if (minutes == null) { pending.Remove(target); return; }
        if (minutes is not (15 or 60)) return;
        if (snapshot.GetProperty("items").EnumerateArray().Any(row => Target(row) == target && !seen(row)))
            pending[target] = now.AddMinutes(minutes.Value);
    }

    internal JsonElement? TakeDue(string? identity, JsonElement? snapshot, Func<JsonElement, bool> seen,
        DateTimeOffset now, bool canShow)
    {
        if (owner != identity) {
            pending.Clear();
            owner = identity;
        }
        if (pending.Count == 0) return null;
        // A transient disconnect has no authoritative list. The reconnect baseline is silent.
        var live = new Dictionary<Reply, JsonElement>();
        if (snapshot is { } current)
            foreach (var item in current.GetProperty("items").EnumerateArray())
                if (Target(item) is { } target && !seen(item)) live[target] = item;
        foreach (var (reply, due) in pending.OrderBy(entry => entry.Value).ToArray()) {
            if (now >= due.AddMinutes(15) || (snapshot != null && !live.ContainsKey(reply))) {
                pending.Remove(reply);
                continue;
            }
            if (canShow && now >= due && live.TryGetValue(reply, out var match)) {
                // A pending managed delivery has its own claim and receipt. Wait for it to settle.
                if (reply.Request != null && match.GetProperty("systemNotification").GetBoolean()) continue;
                pending.Remove(reply);
                return match;
            }
        }
        return null;
    }
}
