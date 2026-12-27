using System;
using System.Text.Json;
using HH.Desktop.Windows;

static void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

static JsonElement Item(string key = "r1", string kind = "result", bool action = false,
    string conversation = "main", string message = "m1", bool seen = false, int offer = 1,
    string? request = null, bool pending = false, int created = 1)
{
    var fields = new System.Collections.Generic.Dictionary<string, object> {
        ["key"] = key, ["kind"] = kind, ["requiresAction"] = action, ["conversationId"] = conversation,
        ["messageId"] = message, ["seen"] = seen, ["outputOffer"] = offer, ["systemNotification"] = pending,
        ["createdAt"] = DateTimeOffset.UnixEpoch.AddSeconds(created)
    };
    if (request != null) fields["outputRequestId"] = request;
    return JsonSerializer.SerializeToElement(fields);
}

static JsonElement Snapshot(params JsonElement[] items) => JsonSerializer.SerializeToElement(new { items });
static bool Unread(JsonElement _) => false;

var start = DateTimeOffset.Parse("2026-01-01T23:55:00Z");
var reply = Item();
var second = Item(key: "r2", message: "m2");
var snapshot = Snapshot(reply, second);
var queue = new PetFollowups();
var owner = "session-a";
JsonElement? Tick(int minutes, bool eligible = true) =>
    queue.TakeDue(owner, snapshot, Unread, start.AddMinutes(minutes), eligible);

Check(Tick(0) == null, "Startup must not create a reminder");
foreach (var denied in new[] { Item(kind: "approval", action: true), Item(kind: "failed"),
    Item(action: true), Item(seen: true), Item(message: ""), Item(conversation: "") })
    Check(!PetFollowups.CanSchedule(denied), "Only unread reply links can be scheduled");
queue.Change("session-b", reply, snapshot, Unread, start, 15);
queue.Change(owner, reply, snapshot, _ => true, start, 15);
queue.Change(owner, reply, Snapshot(second), Unread, start, 15);
queue.Change(owner, reply, snapshot, Unread, start, 0);
Check(queue.Count == 0, "Reject stale and unsupported actions");
queue.Change(owner, reply, snapshot, Unread, start, 15);
Check(queue.Scheduled(owner, reply) == start.AddMinutes(15), "Show local due time");
Check(queue.Scheduled("session-b", reply) == null, "Do not leak reminder state");
Check(Tick(14) == null, "No early reminders");
Check(queue.TakeDue(owner, null, Unread, start.AddMinutes(15), true) == null, "No stale copy while offline");
Check(Tick(16, false) == null, "A reconnect baseline is silent");
Check(Tick(17, false) == null, "Mute, foreground or an open panel defer display");
Check(Tick(18)?.GetProperty("key").GetString() == "r1", "Eligible after reconnect");
Check(Tick(19) == null && queue.Count == 0, "One display only");

queue.Change(owner, reply, snapshot, Unread, start, 60);
queue.Change(owner, reply, snapshot, Unread, start, null);
Check(Tick(60) == null && queue.Count == 0, "Cancellation");
queue.Change(owner, reply, snapshot, Unread, start, 60);
Check(Tick(74, false) == null && Tick(75) == null && queue.Count == 0, "Grace period expires");
queue.Change(owner, reply, snapshot, Unread, start, 15);
Check(queue.TakeDue(null, null, Unread, start, false) == null && queue.Count == 0, "Sign-out clears reminders");
Tick(0);

foreach (var next in new[] { Snapshot(), Snapshot(Item(seen:true)), Snapshot(Item(message:"m2")),
    Snapshot(Item(conversation:"other")), Snapshot(Item(created:2)), Snapshot(Item(offer:2)),
    Snapshot(Item(request:"changed")), Snapshot(Item(kind:"approval",action:true)) }) {
    queue.Change(owner, reply, snapshot, Unread, start, 15);
    Check(queue.TakeDue(owner, next, Unread, start.AddMinutes(15), true) == null && queue.Count == 0,
        "Read, missing or replaced replies expire");
}
queue.Change(owner, reply, snapshot, Unread, start, 15);
Check(queue.TakeDue(owner, snapshot, _ => true, start, false) == null && queue.Count == 0, "Read locally");

var managed = Item(request:"request-a", pending:true);
queue.Change(owner, managed, Snapshot(managed), Unread, start, 15);
Check(queue.TakeDue(owner, Snapshot(managed), Unread, start.AddMinutes(15), true) == null,
    "Do not interfere with a pending delivery");
var settled = Item(request:"request-a");
Check(queue.TakeDue(owner, Snapshot(settled), Unread, start.AddMinutes(16), true) is { } current &&
    PetFollowups.Matches(managed, current), "Use the matching current link after delivery settles");

queue.Change(owner, reply, snapshot, Unread, start, 15);
queue.Change(owner, second, snapshot, Unread, start, 15);
Check(Tick(15) != null && queue.Count == 1, "Only show one reminder at a time");
Check(queue.TakeDue("session-b", snapshot, Unread, start.AddMinutes(16), true) == null && queue.Count == 0,
    "An account switch discards a pending reminder even for an identical reply link");
