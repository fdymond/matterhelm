namespace MatterHelm.Ui;

/// <summary>Pure work-area centring and clamping arithmetic for top-level windows.</summary>
internal static class WindowPlacement
{
    internal static Point ClampLocation(Rectangle workArea, Size size, Point requested) => new(
        Math.Clamp(requested.X, workArea.Left, Math.Max(workArea.Left, workArea.Right - size.Width)),
        Math.Clamp(requested.Y, workArea.Top, Math.Max(workArea.Top, workArea.Bottom - size.Height)));

    internal static Point CenterIn(Rectangle workArea, Size size) => new(
        workArea.Left + ((workArea.Width - size.Width) / 2),
        workArea.Top + ((workArea.Height - size.Height) / 2));
}
