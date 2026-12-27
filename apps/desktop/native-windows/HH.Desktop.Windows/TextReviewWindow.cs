using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace HH.Desktop.Windows;

// A separate, short-lived editor. No clipboard polling or shared pet draft.
internal sealed class TextReviewWindow : Window
{
    private const int Limit = 12000;
    private readonly PetChat composer = new();
    private readonly TextBox instruction = Editor();
    private readonly TextBox passage = Editor();
    private readonly TextBlock status = new() { TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock counter = new() { VerticalAlignment = VerticalAlignment.Center };
    private readonly Button send, discard, paste, inspect;
    private readonly WrapPanel presets = new();
    private readonly Func<string, string> text;
    private readonly Func<bool> current;
    private readonly Func<PetChat, Task<bool>> submit;
    private readonly Action open;
    private bool closed;

    internal TextReviewWindow(Func<string, string> text, string? name, Func<bool> current,
        Func<PetChat, Task<bool>> submit, Action open)
    {
        this.text = text;
        this.current = current;
        this.submit = submit;
        this.open = open;
        Title = text("clip.title");
        Width = 570;
        Height = 554;
        MinWidth = 490;
        MinHeight = 480;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = SystemColors.WindowBrush;
        Foreground = SystemColors.WindowTextBrush;
        if (!SystemParameters.HighContrast) {
            Foreground = Ink;
            status.Foreground = new SolidColorBrush(Color.FromRgb(161, 42, 42));
            counter.Foreground = new SolidColorBrush(Color.FromRgb(82, 94, 110));
        }
        FontSize = 14;
        UseLayoutRounding = true;
        var root = new DockPanel { Margin = new Thickness(22, 18, 22, 18) };
        Content = root;
        void Add(FrameworkElement element, Dock side = Dock.Top)
        {
            DockPanel.SetDock(element, side);
            root.Children.Add(element);
        }
        Add(new TextBlock {
            Text = string.IsNullOrWhiteSpace(name) ? text("pet.openMainTitle") : string.Format(text("clip.target"), name),
            FontSize = 20, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis
        });
        Add(new TextBlock { Text = text("clip.hint"), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 5, 0, 14) });
        foreach (var key in new[] { "clip.summary", "clip.translate", "clip.actions" }) {
            var button = ActionButton(text(key));
            button.Margin = new Thickness(0, 0, 8, 8);
            button.Click += (_, _) => {
                instruction.Text = text(key + "Prompt");
                instruction.Focus();
                instruction.SelectAll();
            };
            presets.Children.Add(button);
        }
        Add(presets);
        instruction.Height = 70;
        instruction.Text = text("clip.summaryPrompt");
        AutomationProperties.SetName(instruction, text("clip.instruction"));
        Add(instruction);

        var label = new DockPanel { Margin = new Thickness(0, 12, 0, 7) };
        paste = ActionButton(text("clip.paste"));
        paste.Click += (_, _) => {
            if (!current() || composer.Sending) return;
            passage.Focus();
            try {
                if (Clipboard.ContainsText()) passage.Paste();
                else status.Text = text("clip.pasteError");
            } catch (Exception error) when (error is ExternalException or InvalidOperationException) {
                status.Text = text("clip.pasteError");
            }
        };
        DockPanel.SetDock(paste, Dock.Right);
        label.Children.Add(paste);
        DockPanel.SetDock(counter, Dock.Right);
        label.Children.Add(counter);
        label.Children.Add(new TextBlock { Text = text("clip.passage"), VerticalAlignment = VerticalAlignment.Center,
            FontWeight = FontWeights.SemiBold });
        Add(label);

        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        discard = ActionButton(text("clip.cancel"));
        discard.Click += (_, _) => Close();
        inspect = ActionButton(text("pet.open"));
        inspect.Click += (_, _) => { if (current()) open(); };
        send = ActionButton(text("clip.send"), primary: true);
        send.FontWeight = FontWeights.SemiBold;
        send.Click += async (_, _) => await Submit();
        actions.Children.Add(discard);
        actions.Children.Add(inspect);
        actions.Children.Add(send);
        Add(actions, Dock.Bottom);
        status.Margin = new Thickness(0, 6, 0, 6);
        status.MinHeight = 22;
        AutomationProperties.SetLiveSetting(status, AutomationLiveSetting.Polite);
        Add(status, Dock.Bottom);
        AutomationProperties.SetName(passage, text("clip.passage"));
        Add(passage);

        Loaded += (_, _) => passage.Focus();
        PreviewKeyDown += (_, e) => {
            if (e.Key == Key.Escape && !composer.Sending) Close();
        };
        Closing += (_, e) => { if (composer.Sending && current()) e.Cancel = true; };
        Closed += (_, _) => {
            closed = true;
            foreach (var field in new[] { instruction, passage }) {
                field.IsUndoEnabled = false;
                field.Clear();
            }
            composer.Edit("");
        };
        instruction.TextChanged += (_, _) => Refresh();
        passage.TextChanged += (_, _) => Refresh();
        Refresh();
    }

    private static TextBox Editor() => new() {
        AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        Padding = new Thickness(8), BorderBrush = SystemColors.ActiveBorderBrush, AllowDrop = false
    };
    private static readonly Brush Ink = new SolidColorBrush(Color.FromRgb(43, 54, 71));

    private static Button ActionButton(string label, bool primary = false)
    {
        var button = new Button { Content = label, MinHeight = 34, Padding = new Thickness(12, 4, 12, 4),
            Margin = new Thickness(8, 0, 0, 0) };
        if (SystemParameters.HighContrast) return button;
        button.Foreground = primary ? Brushes.White : Ink;
        var surface = new FrameworkElementFactory(typeof(Border)) { Name = "Surface" };
        surface.SetValue(Border.BackgroundProperty, primary ? Ink : new SolidColorBrush(Color.FromRgb(238, 241, 245)));
        surface.SetValue(Border.CornerRadiusProperty, new CornerRadius(7));
        surface.SetValue(Border.PaddingProperty, button.Padding);
        surface.SetValue(Border.BorderThicknessProperty, new Thickness(2));
        var content = new FrameworkElementFactory(typeof(ContentPresenter));
        content.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        content.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        surface.AppendChild(content);
        var template = new ControlTemplate(typeof(Button)) { VisualTree = surface };
        void When(DependencyProperty state, bool active, DependencyProperty property, object value)
        {
            var trigger = new Trigger { Property = state, Value = active };
            trigger.Setters.Add(new Setter(property, value, "Surface"));
            template.Triggers.Add(trigger);
        }
        When(IsMouseOverProperty, true, Border.BackgroundProperty,
            new SolidColorBrush(primary ? Color.FromRgb(61, 79, 104) : Color.FromRgb(220, 228, 237)));
        When(IsKeyboardFocusedProperty, true, Border.BorderBrushProperty, SystemColors.HighlightBrush);
        When(Button.IsPressedProperty, true, OpacityProperty, 0.8);
        When(IsEnabledProperty, false, OpacityProperty, 0.5);
        button.Template = template;
        return button;
    }

    private string Message => instruction.Text.Trim() +
        (string.IsNullOrWhiteSpace(passage.Text) ? "" : "\n\n" + passage.Text.Trim());

    private void Refresh()
    {
        if (closed) return;
        var value = Message;
        var busy = composer.Sending;
        var valid = value.Length <= Limit && !string.IsNullOrWhiteSpace(passage.Text)
            && !string.IsNullOrWhiteSpace(instruction.Text);
        if (!busy) composer.Edit(valid ? value : "");
        counter.Text = value.Length + " / " + Limit;
        status.Text = value.Length > Limit ? text("clip.tooLong") : composer.Error switch {
            PetSendError.NotSent => text("pet.sendNotSent"),
            PetSendError.Rejected => text("pet.sendRejected"),
            PetSendError.Unconfirmed => text("pet.sendUnconfirmed"),
            _ => ""
        };
        inspect.Visibility = composer.Error == PetSendError.Unconfirmed ? Visibility.Visible : Visibility.Collapsed;
        instruction.IsReadOnly = passage.IsReadOnly = busy;
        presets.IsEnabled = paste.IsEnabled = discard.IsEnabled = !busy;
        send.IsEnabled = !busy && valid && current();
        send.Content = text(busy ? "clip.working" : "clip.send");
    }

    private async Task Submit()
    {
        if (closed || !current() || !send.IsEnabled || composer.Sending || composer.Draft != Message) return;
        var pending = submit(composer);
        Refresh();
        var accepted = await pending;
        if (closed || !current()) return;
        if (!accepted) { Refresh(); return; }
        Close();
        if (current()) open();
    }
}
