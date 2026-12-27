using System;
using System.Linq;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

namespace HH.Desktop.Windows;

internal sealed partial class CompanionWindow
{
    private readonly PetFollowups followups = new();
    private string? followupKey;

    private StackPanel FollowupActions(string identity, JsonElement item)
    {
        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        var hint = main.PetText("pet.followupHint");
        void Add(string key, int? minutes)
        {
            var label = main.PetText(key);
            var button = PanelButton(PanelText(label, 12, FontWeights.Medium, Brushes.SteelBlue), 76, 28);
            button.ToolTip = hint;
            AutomationProperties.SetName(button, minutes == null ? label : main.PetText("pet.followupIn") + " " + label);
            button.Click += (_, _) => {
                if (identity != pets.Identity || snapshot is not { } current) return;
                followups.Change(identity, item, current, pets.IsSeen, DateTimeOffset.UtcNow, minutes);
                // Leave unrelated inbox rows, scroll position and approval lookups untouched.
                Refresh();
                actions.Children.OfType<Button>().FirstOrDefault()?.Focus();
            };
            actions.Children.Add(button);
        }
        void Refresh()
        {
            actions.Children.Clear();
            if (followups.Scheduled(identity, item) is { } due) {
                var status = PanelText(string.Format(main.PetText("pet.followupAt"), due.ToLocalTime().ToString("HH:mm")),
                    12, FontWeights.Medium, PanelMuted);
                status.ToolTip = hint;
                actions.Children.Add(status);
                Add("pet.followupCancel", null);
            } else {
                actions.Children.Add(PanelText(main.PetText("pet.followupIn"), 12, FontWeights.Normal, PanelMuted));
                Add("pet.followupShort", 15);
                Add("pet.followupLong", 60);
            }
        }
        Refresh();
        return actions;
    }
}
