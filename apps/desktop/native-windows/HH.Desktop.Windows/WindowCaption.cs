using System;
using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace HH.Desktop.Windows;

internal sealed class WindowCaption(Window window) : IDisposable
{
    // DWMWINDOWATTRIBUTE values introduced in Windows 11 build 22000.
    private const int UseImmersiveDarkMode = 20;
    private const int CaptionColor = 35;
    private const int TextColor = 36;
    private const int SystemColor = -1;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    private string? navigation;

    internal static (int Fill, int Text, int Dark)? Colors(string? color, bool highContrast)
    {
        if (color is not { Length: 7 } || color[0] != '#' ||
            !int.TryParse(color.AsSpan(1), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var rgb))
            return null;
        if (highContrast) return (SystemColor, SystemColor, 0);

        int red = rgb >> 16, green = (rgb >> 8) & 255, blue = rgb & 255;
        // COLORREF stores red in the low byte. The sidebar can be dark even in a light theme.
        int fill = red | (green << 8) | (blue << 16);
        var luminance = 0.2126 * Linear(red) + 0.7152 * Linear(green) + 0.0722 * Linear(blue);
        return luminance > 0.179 ? (fill, 0, 0) : (fill, 0xffffff, 1);
    }

    private static double Linear(int channel)
    {
        var value = channel / 255.0;
        return value <= 0.04045 ? value / 12.92 : Math.Pow((value + 0.055) / 1.055, 2.4);
    }

    public bool Update(string? color)
    {
        if (Colors(color, SystemParameters.HighContrast) is not { } values) return false;
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return true;
        var handle = new WindowInteropHelper(window).Handle;
        if (handle == IntPtr.Zero) return false;
        if (navigation == null) SystemParameters.StaticPropertyChanged += OnSettingsChanged;
        navigation = color;
        return DwmSetWindowAttribute(handle, CaptionColor, ref values.Fill, sizeof(int)) >= 0
            && DwmSetWindowAttribute(handle, TextColor, ref values.Text, sizeof(int)) >= 0
            && DwmSetWindowAttribute(handle, UseImmersiveDarkMode, ref values.Dark, sizeof(int)) >= 0;
    }

    private void OnSettingsChanged(object? sender, PropertyChangedEventArgs args)
    {
        if (args.PropertyName == nameof(SystemParameters.HighContrast))
            window.Dispatcher.InvokeAsync(() => Update(navigation));
    }

    public void Dispose()
    {
        SystemParameters.StaticPropertyChanged -= OnSettingsChanged;
        navigation = null;
    }
}
