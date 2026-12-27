using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using HH.Desktop.Windows;
using Forms = System.Windows.Forms;

internal static class Check
{
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, int message, IntPtr id, IntPtr data);

    private static void Require(bool value, string step)
    {
        if (!value) throw new InvalidOperationException(step);
    }

    [STAThread]
    private static void Main(string[] args)
    {
        var file = Path.Combine(args[0], "main-chat-shortcut");
        using var source = new HwndSource(new HwndSourceParameters("Main Chat shortcut test") {
            WindowStyle = 0, Width = 1, Height = 1
        });
        var registrations = new Dictionary<int, uint>();
        var opens = 0;
        var blocked = false;
        var locale = "en";
        string? warning = null;
        // Exercise the actual native message hook without claiming any user shortcuts.
        bool Register(IntPtr hwnd, int id, uint modifiers, uint key)
        {
            Require(hwnd == source.Handle && modifiers == 0x4006, "no-repeat registration");
            return !blocked && registrations.TryAdd(id, key);
        }
        bool Release(IntPtr hwnd, int id) => hwnd == source.Handle && registrations.Remove(id);
        void Press(int id, int key, int flags = 6) =>
            SendMessage(source.Handle, 0x0312, id, (key << 16) | flags);
        MainChatShortcut Start(Forms.ContextMenuStrip menu)
        {
            var controller = new MainChatShortcut(menu, args[0], () => opens++,
                key => locale + "/" + key, message => warning = message, Register, Release);
            controller.Attach(source);
            controller.Attach(source);
            return controller;
        }
        using (var menu = new Forms.ContextMenuStrip())
        using (var controller = Start(menu)) {
            var launch = (Forms.ToolStripMenuItem)menu.Items["tray.mainChat"]!;
            var options = (Forms.ToolStripMenuItem)menu.Items["tray.mainShortcut"]!;
            var off = (Forms.ToolStripMenuItem)options.DropDownItems["tray.shortcutOff"]!;
            var space = (Forms.ToolStripMenuItem)options.DropDownItems["space"]!;
            var h = (Forms.ToolStripMenuItem)options.DropDownItems["h"]!;
            Require(off.Checked && registrations.Count == 0 && !File.Exists(file), "off by default");
            launch.PerformClick();
            Require(opens == 1, "tray without shortcut");
            space.PerformClick();
            Require(File.ReadAllText(file) == "space" && space.Checked && !off.Checked, "save choice");
            Require(launch.ShortcutKeyDisplayString == "Ctrl+Shift+Space", "label");
            Press(0x4841, 0x20);
            Press(0x4841, 0x20, 2);
            Press(0x4841, 0x48);
            Require(opens == 2, "only matching hotkey opens");
            blocked = true;
            h.PerformClick();
            Require(warning == "en/tray.shortcutConflict" && space.Checked && !h.Checked &&
                registrations.Count == 1 && File.ReadAllText(file) == "space", "conflict preserves previous");
            blocked = false;
            Directory.CreateDirectory(file + ".tmp");
            h.PerformClick();
            Require(warning == "en/tray.shortcutSaveFailed" && registrations.Count == 1 &&
                registrations.ContainsKey(0x4841) && space.Checked, "failed write releases candidate");
            Directory.Delete(file + ".tmp");
            h.PerformClick();
            h.PerformClick();
            Require(registrations.Count == 1 && registrations[0x4842] == 0x48 && h.Checked, "switch");
            Press(0x4841, 0x20);
            Press(0x4842, 0x48);
            Require(opens == 3, "ignore stale message");
            locale = "zh-CN";
            controller.Refresh();
            Require(h.Checked && launch.Text == "zh-CN/tray.mainChat" &&
                off.Text == "zh-CN/tray.shortcutOff", "live localization");
        }
        Press(0x4842, 0x48);
        Require(opens == 3 && registrations.Count == 0, "release and remove hook");
        using (var menu = new Forms.ContextMenuStrip())
        using (var controller = Start(menu)) {
            Press(0x4842, 0x48);
            Require(opens == 4 && registrations.Count == 1, "restore once");
        }
        blocked = true;
        using (var menu = new Forms.ContextMenuStrip())
        using (var controller = Start(menu)) {
            var options = (Forms.ToolStripMenuItem)menu.Items["tray.mainShortcut"]!;
            Require(options.Text!.Contains("shortcutUnavailable") && registrations.Count == 0,
                "startup conflict stays inactive");
            blocked = false;
            options.DropDownItems["h"]!.PerformClick();
            Require(registrations.Count == 1 && !options.Text!.Contains("shortcutUnavailable"), "retry");
            options.DropDownItems["tray.shortcutOff"]!.PerformClick();
            Require(registrations.Count == 0 && !File.Exists(file), "opt out");
        }
        File.WriteAllText(file, "invalid");
        using (var menu = new Forms.ContextMenuStrip())
        using (var controller = Start(menu))
            Require(registrations.Count == 0 &&
                menu.Items["tray.mainShortcut"]!.Text!.Contains("shortcutUnreadable"), "unknown preference");
    }
}
