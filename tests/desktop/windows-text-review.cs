using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Threading;
using HH.Desktop.Windows;

internal static class Program
{
    static void Check(bool ok, string why) { if (!ok) throw new Exception(why); }
    static IEnumerable<FrameworkElement> Controls(FrameworkElement root)
    {
        yield return root;
        foreach (var child in LogicalTreeHelper.GetChildren(root).OfType<FrameworkElement>())
            foreach (var item in Controls(child)) yield return item;
    }

    [STAThread]
    static void Main()
    {
        var active = true;
        var opened = 0;
        var attempts = new List<string>();
        var pending = new TaskCompletionSource<JsonElement>();
        var requests = 0;
        Task<JsonElement> Request(string path, CancellationToken token, object? body)
        {
            requests++;
            if (body == null) return Task.FromResult(JsonSerializer.SerializeToElement(new { conversationId = "main" }));
            Check(path == "/hh-api/v1/chat/conversations/main/messages?response=receipt", "wrong target");
            var sent = JsonSerializer.SerializeToElement(body);
            Check(sent.GetProperty("text").GetString() == "Explain\n\n一段文字", "unexpected content");
            attempts.Add(sent.GetProperty("clientMessageId").GetString()!);
            return attempts.Count == 1 ? pending.Task :
                Task.FromResult(JsonSerializer.SerializeToElement(new { messageId = "saved" }));
        }
        TextReviewWindow Create() => new(key => key, "Test", () => active,
            composer => composer.Send(default, Request), () => opened++);
        var window = Create();
        var controls = Controls(window).ToList();
        Button Button(string key) => controls.OfType<Button>().Single(c => Equals(c.Content, key));
        static void Click(Button button) => button.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Button.ClickEvent));
        TextBox Field(string key) => controls.OfType<TextBox>().Single(c => AutomationProperties.GetName(c) == key);
        var send = Button("clip.send");
        var prompt = Field("clip.instruction");
        var passage = Field("clip.passage");
        Check(!send.IsEnabled && passage.Text == "", "opening captured content");
        Click(Button("clip.translate"));
        Check(prompt.Text == "clip.translatePrompt", "template");
        passage.Text = new string('a', 12001);
        Check(!send.IsEnabled && passage.Text.Length == 12001, "limit must not truncate");
        prompt.Text = " ";
        passage.Text = "一段文字";
        Check(!send.IsEnabled, "blank instruction");
        prompt.Text = "Explain";
        Check(send.IsEnabled && requests == 0, "typing should be local");
        Click(send);
        Click(send);
        Check(passage.IsReadOnly && !send.IsEnabled && attempts.Count == 1, "double click");
        pending.SetResult(JsonSerializer.SerializeToElement(new { }));
        Dispatcher.CurrentDispatcher.Invoke(DispatcherPriority.ApplicationIdle, new Action(() => {}));
        Check(send.IsEnabled && passage.Text == "一段文字" && opened == 0, "lost receipt");
        Check(Button("pet.open").Visibility == Visibility.Visible, "inspect before retry");
        Click(send);
        Check(attempts.Count == 2 && attempts[0] == attempts[1] && opened == 1, "confirmed retry");
        Check(passage.Text == "" && prompt.Text == "", "discard after send");

        window = Create();
        controls = Controls(window).ToList();
        passage = Field("clip.passage");
        passage.Text = "unshared";
        active = false;
        Click(Button("clip.send"));
        window.Close();
        Check(passage.Text == "" && requests == 4 && opened == 1, "account change");
    }
}
