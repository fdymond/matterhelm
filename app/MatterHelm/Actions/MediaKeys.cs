namespace MatterHelm.Actions;

/// <summary>Focused-first media-key actions exposed to the action executor.</summary>
public static class MediaKeys
{
    private const ushort VkMediaNextTrack = 0xB0;
    private const ushort VkMediaPrevTrack = 0xB1;
    private const ushort VkMediaStop = 0xB2;

    private static readonly IMediaSessionController SessionController = new WindowsMediaSessionController();
    private static readonly IForegroundMediaCommandSender ForegroundSender = new WindowsForegroundMediaCommandSender();
    private static readonly IMediaVerificationDelay Delay = new TaskMediaVerificationDelay();
    private static readonly UnverifiableMediaRepeatGuard RepeatGuard = new();
    private static readonly AsyncLocal<MacroRouteContext?> MacroRoute = new();

    /// <summary>Routes play/pause to the focused app, then an ownership-pinned absolute session fallback.</summary>
    public static bool PlayPause() => RouteDefault(ForegroundMediaCommand.PlayPause);

    /// <summary>Routes play/pause and preserves a specific failure reason.</summary>
    public static ActionExecutionResult PlayPauseDetailed() => RouteDefaultDetailed(ForegroundMediaCommand.PlayPause);

    /// <summary>Sends the next-track media key. Returns false if injection failed.</summary>
    public static bool NextTrack()
    {
        RepeatGuard.Reset();
        return SendKey(VkMediaNextTrack, "next track", ForegroundMediaCommand.Next);
    }

    /// <summary>Sends the previous-track media key. Returns false if injection failed.</summary>
    public static bool PreviousTrack()
    {
        RepeatGuard.Reset();
        return SendKey(VkMediaPrevTrack, "previous track", ForegroundMediaCommand.Previous);
    }

    /// <summary>Sends the media-stop key. Returns false if injection failed.</summary>
    public static bool Stop()
    {
        RepeatGuard.Reset();
        return SendKey(VkMediaStop, "stop", ForegroundMediaCommand.Stop);
    }

    /// <summary>Routes absolute play to the focused app, then an ownership-pinned session fallback.</summary>
    public static bool Play() => RouteDefault(ForegroundMediaCommand.Play);

    /// <summary>Routes absolute play and preserves a specific failure reason.</summary>
    public static ActionExecutionResult PlayDetailed() => RouteDefaultDetailed(ForegroundMediaCommand.Play);

    /// <summary>Routes absolute pause to the focused app, then an ownership-pinned session fallback.</summary>
    public static bool Pause() => RouteDefault(ForegroundMediaCommand.Pause);

    /// <summary>Routes absolute pause and preserves a specific failure reason.</summary>
    public static ActionExecutionResult PauseDetailed() => RouteDefaultDetailed(ForegroundMediaCommand.Pause);

    private static bool RouteDefault(ForegroundMediaCommand command) => RouteDefaultDetailed(command).Ok;

    private static ActionExecutionResult RouteDefaultDetailed(ForegroundMediaCommand command) =>
        RouteDetailed(command, SessionController, ForegroundSender, Delay, RepeatGuard, WriteRouteLog);

    internal static ActionExecutionResult RouteDetailedForTest(
        ForegroundMediaCommand command,
        IMediaSessionController controller,
        IForegroundMediaCommandSender foreground,
        IMediaVerificationDelay delay,
        IUnverifiableMediaRepeatGuard repeatGuard,
        Action<string, string> log) =>
        RouteDetailed(command, controller, foreground, delay, repeatGuard, log);

    private static ActionExecutionResult RouteDetailed(
        ForegroundMediaCommand command,
        IMediaSessionController controller,
        IForegroundMediaCommandSender foreground,
        IMediaVerificationDelay delay,
        IUnverifiableMediaRepeatGuard repeatGuard,
        Action<string, string> log)
    {
        PendingScreensaverRoute? pending = MacroRoute.Value?.Consume();
        if (pending is { Target: null })
        {
            return ActionExecutionResult.Failure(
                $"captured screensaver focus target is unavailable: {pending.Error}");
        }

        if (pending?.Target is ForegroundMediaTarget target)
        {
            return FocusedMediaRouter.RouteCapturedTargetDetailed(
                command,
                target,
                controller,
                foreground,
                delay,
                repeatGuard,
                FocusedMediaRouter.ProductionRoutingPolicy,
                log);
        }

        return
        FocusedMediaRouter.RouteDetailed(
            command,
            controller,
            foreground,
            delay,
            repeatGuard,
            FocusedMediaRouter.ProductionRoutingPolicy,
            log);
    }

    /// <summary>Scopes a failed screensaver restore to the macro currently executing on this async flow.</summary>
    internal static IDisposable BeginMacroRouteScope()
    {
        MacroRouteContext? previous = MacroRoute.Value;
        MacroRoute.Value = new MacroRouteContext();
        return new MacroRouteScope(previous);
    }

    internal static void RememberScreensaverRestoreFailure(
        ForegroundMediaTarget? target,
        string reason)
    {
        MacroRouteContext? context = MacroRoute.Value;
        if (context is not null)
        {
            context.Pending = new PendingScreensaverRoute(target, reason);
        }
    }

    /// <summary>Clears a refused-restore route after a later successful restore in the same macro.</summary>
    internal static void ClearScreensaverRestoreFailure()
    {
        MacroRouteContext? context = MacroRoute.Value;
        if (context is not null)
        {
            context.Pending = null;
        }
    }

    internal static LogLevel RouteLogLevel(string level) => level switch
    {
        "DEBUG" => LogLevel.Debug,
        "ERROR" => LogLevel.Error,
        _ => LogLevel.Warn,
    };

    private static void WriteRouteLog(string level, string message)
    {
        switch (RouteLogLevel(level))
        {
            case LogLevel.Debug:
                Log.Debug(message);
                break;
            case LogLevel.Error:
                Log.Error(message);
                break;
            default:
                Log.Warn(message);
                break;
        }
    }

    private static bool SendKey(
        ushort virtualKey,
        string name,
        ForegroundMediaCommand capturedCommand)
    {
        PendingScreensaverRoute? pending = MacroRoute.Value?.Consume();
        if (pending is { Target: null })
        {
            WriteRouteLog(
                "WARN",
                $"media routing '{FocusedMediaRouter.Verb(capturedCommand)}': captured screensaver focus target is unavailable: {pending.Error}.");
            return false;
        }

        if (pending?.Target is ForegroundMediaTarget target)
        {
            return FocusedMediaRouter.SendCapturedTargetDetailed(
                capturedCommand,
                target,
                ForegroundSender,
                WriteRouteLog).Ok;
        }

        var inputs = new NativeInput.Input[2];
        for (int i = 0; i < inputs.Length; i++)
        {
            inputs[i].Type = NativeInput.InputKeyboard;
            inputs[i].Union.Keyboard.VirtualKey = virtualKey;
            inputs[i].Union.Keyboard.Flags = NativeInput.KeyEventFExtendedKey;
        }

        inputs[1].Union.Keyboard.Flags |= NativeInput.KeyEventFKeyUp;
        return NativeInput.Send(inputs, $"media key '{name}'");
    }

    private sealed class MacroRouteContext
    {
        internal PendingScreensaverRoute? Pending { get; set; }

        internal PendingScreensaverRoute? Consume()
        {
            PendingScreensaverRoute? pending = Pending;
            Pending = null;
            return pending;
        }
    }

    private sealed record PendingScreensaverRoute(ForegroundMediaTarget? Target, string Error);

    private sealed class MacroRouteScope(MacroRouteContext? previous) : IDisposable
    {
        private bool _disposed;

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            MacroRoute.Value = previous;
        }
    }
}
