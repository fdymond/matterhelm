using MatterHelm.Ui;
using Xunit;

namespace MatterHelm.Tests;

public static class WindowPlacementTests
{
    [Fact]
    public static void ClampLocationLeavesWindowFullyInsideWorkAreaUnchanged()
    {
        Point requested = new(120, 230);

        Point actual = WindowPlacement.ClampLocation(
            new Rectangle(100, 200, 800, 600),
            new Size(300, 200),
            requested);

        Assert.Equal(requested, actual);
    }

    [Fact]
    public static void ClampLocationPullsWindowInsideRightAndBottomEdges()
    {
        Point actual = WindowPlacement.ClampLocation(
            new Rectangle(100, 200, 800, 600),
            new Size(300, 200),
            new Point(750, 700));

        Assert.Equal(new Point(600, 600), actual);
    }

    [Fact]
    public static void ClampLocationPullsWindowInsideLeftAndTopEdges()
    {
        Point actual = WindowPlacement.ClampLocation(
            new Rectangle(100, 200, 800, 600),
            new Size(300, 200),
            new Point(-50, 20));

        Assert.Equal(new Point(100, 200), actual);
    }

    [Theory]
    [InlineData(801, 200, 100, 450)]
    [InlineData(300, 601, 400, 200)]
    [InlineData(801, 601, 100, 200)]
    [InlineData(800, 600, 100, 200)]
    public static void ClampLocationPinsOversizedOrExactFitDimensionsToLeftOrTopWithoutThrowing(
        int width,
        int height,
        int expectedX,
        int expectedY)
    {
        Point actual = WindowPlacement.ClampLocation(
            new Rectangle(100, 200, 800, 600),
            new Size(width, height),
            new Point(400, 450));

        Assert.Equal(new Point(expectedX, expectedY), actual);
    }

    [Fact]
    public static void ClampLocationSupportsNegativeOriginWorkAreas()
    {
        Point actual = WindowPlacement.ClampLocation(
            new Rectangle(-1920, -1080, 1920, 1080),
            new Size(640, 480),
            new Point(-100, -100));

        Assert.Equal(new Point(-640, -480), actual);
    }

    [Fact]
    public static void ClampLocationHandlesZeroSizeWindowAndWorkAreaEdges()
    {
        Assert.Equal(
            new Point(900, 800),
            WindowPlacement.ClampLocation(
                new Rectangle(100, 200, 800, 600),
                Size.Empty,
                new Point(int.MaxValue, int.MaxValue)));
        Assert.Equal(
            new Point(-20, -30),
            WindowPlacement.ClampLocation(
                new Rectangle(-20, -30, 0, 0),
                new Size(10, 10),
                Point.Empty));
    }

    [Fact]
    public static void CenterInUsesIntegerDivisionForOddRemainders()
    {
        Point actual = WindowPlacement.CenterIn(
            new Rectangle(100, 200, 800, 600),
            new Size(301, 201));

        Assert.Equal(new Point(349, 399), actual);
    }

    [Fact]
    public static void CenterInCentersOversizedWindowBeyondWorkAreaOrigin()
    {
        Point actual = WindowPlacement.CenterIn(
            new Rectangle(-100, -50, 800, 600),
            new Size(1001, 801));

        Assert.Equal(new Point(-200, -150), actual);
    }
}
