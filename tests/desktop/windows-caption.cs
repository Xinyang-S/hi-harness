using System;
using System.Windows;
using System.Windows.Interop;
using HH.Desktop.Windows;

internal static class Check
{
    [STAThread]
    public static void Main()
    {
        if (WindowCaption.Colors("#203146", false) != (0x463120, 0xffffff, 1))
            throw new Exception("Dark caption should have light text");
        if (WindowCaption.Colors("#fFeda9", false) != (0xa9edff, 0, 0))
            throw new Exception("Light caption should have dark text");
        if (WindowCaption.Colors("#203146", true) != (-1, -1, 0))
            throw new Exception("High contrast must return control to the system");

        var window = new Window { ShowInTaskbar = false };
        new WindowInteropHelper(window).EnsureHandle();
        using var caption = new WindowCaption(window);
        try
        {
            if (!caption.Update("#203146")) throw new Exception("Rejected dark caption");
            foreach (var bad in new string?[] { null, "bad", " #abcde", "#11223344", "# 12345", "#aabbzz", "#abc123\n" })
                if (caption.Update(bad)) throw new Exception("Invalid caption accepted");
            if (!caption.Update("#fFeda9")) throw new Exception("Rejected light caption");
        }
        finally { window.Close(); }
    }
}
