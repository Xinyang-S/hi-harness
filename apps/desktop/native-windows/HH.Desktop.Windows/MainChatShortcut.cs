using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using Forms = System.Windows.Forms;

namespace HH.Desktop.Windows;

// The main window owns the registration. Releasing its hidden WebView does not affect the shortcut.
internal sealed class MainChatShortcut : IDisposable
{
    private const int WmHotKey = 0x0312;
    private const uint ControlShift = 0x0002 | 0x0004;
    private const uint NoRepeat = 0x4000;
    private sealed record Choice(int Id, uint Key, string Name, string Label);
    private static readonly Choice[] choices = [
        new(0x4841, 0x20, "space", "Ctrl+Shift+Space"),
        new(0x4842, 0x48, "h", "Ctrl+Shift+H")
    ];

    [DllImport("user32.dll")]
    private static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr hwnd, int id);

    private readonly string file;
    private readonly Action open;
    private readonly Func<string, string> text;
    private readonly Action<string> report;
    private readonly Func<IntPtr, int, uint, uint, bool> register;
    private readonly Func<IntPtr, int, bool> unregister;
    private readonly Forms.ToolStripMenuItem launch = new() { Name = "tray.mainChat" };
    private readonly Forms.ToolStripMenuItem shortcuts = new() { Name = "tray.mainShortcut" };
    private readonly Forms.ToolStripMenuItem off = new() { Name = "tray.shortcutOff" };
    private HwndSource? source;
    private Choice? active;
    private string? startupError;
    private bool disposed;

    internal MainChatShortcut(Forms.ContextMenuStrip tray, string directory, Action open,
        Func<string, string> text, Action<string> report,
        Func<IntPtr, int, uint, uint, bool>? register = null,
        Func<IntPtr, int, bool>? unregister = null)
    {
        file = Path.Combine(directory, "main-chat-shortcut");
        this.open = open;
        this.text = text;
        this.report = report;
        this.register = register ?? RegisterHotKey;
        this.unregister = unregister ?? UnregisterHotKey;
        launch.Click += (_, _) => { if (!disposed) open(); };
        off.Click += (_, _) => Select(null);
        shortcuts.DropDownItems.Add(off);
        foreach (var choice in choices) {
            var option = new Forms.ToolStripMenuItem(choice.Label) { Name = choice.Name };
            option.Click += (_, _) => Select(choice);
            shortcuts.DropDownItems.Add(option);
        }
        tray.Items.Add(launch);
        tray.Items.Add(shortcuts);
        Refresh();
    }

    internal void Refresh()
    {
        launch.Text = text(launch.Name!);
        launch.ShortcutKeyDisplayString = active?.Label ?? "";
        shortcuts.Text = text(shortcuts.Name!) + (startupError == null ? "" : " · " + text(startupError));
        off.Text = text(off.Name!);
        off.Checked = active == null && startupError == null;
        foreach (Forms.ToolStripMenuItem item in shortcuts.DropDownItems)
            if (item != off) item.Checked = item.Name == active?.Name;
    }

    internal void Attach(HwndSource window)
    {
        if (disposed || source != null) return;
        source = window;
        window.AddHook(OnMessage);
        try {
            if (File.Exists(file)) {
                var name = File.ReadAllText(file);
                var saved = Array.Find(choices, choice => choice.Name == name);
                if (saved == null) startupError = "tray.shortcutUnreadable";
                else if (register(window.Handle, saved.Id, ControlShift | NoRepeat, saved.Key)) active = saved;
                else startupError = "tray.shortcutUnavailable";
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) {
            startupError = "tray.shortcutUnreadable";
        }
        Refresh();
    }

    private void Select(Choice? next)
    {
        if (disposed || source == null || (next == active && startupError == null)) return;
        // Reserve first so a conflict never costs the user the current binding.
        if (next != null && !register(source.Handle, next.Id, ControlShift | NoRepeat, next.Key)) {
            report(text("tray.shortcutConflict"));
            return;
        }
        try {
            if (next == null) File.Delete(file);
            else {
                File.WriteAllText(file + ".tmp", next.Name);
                File.Move(file + ".tmp", file, true);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) {
            if (next != null) unregister(source.Handle, next.Id);
            report(text("tray.shortcutSaveFailed"));
            return;
        }
        if (active != null) unregister(source.Handle, active.Id);
        active = next;
        startupError = null;
        Refresh();
    }

    private IntPtr OnMessage(IntPtr hwnd, int message, IntPtr id, IntPtr data, ref bool handled)
    {
        // An old WM_HOTKEY can remain queued after the user changes the combination.
        if (!disposed && message == WmHotKey && active != null && id == active.Id &&
            ((data.ToInt64() >> 16) & 0xffff) == active.Key && (data.ToInt64() & 0xffff) == ControlShift) {
            handled = true;
            open();
        }
        return IntPtr.Zero;
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        if (source != null && !source.IsDisposed) {
            if (active != null) unregister(source.Handle, active.Id);
            source.RemoveHook(OnMessage);
        }
        source = null;
        active = null;
    }
}
