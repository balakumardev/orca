/// Decides whether the window list drops a window by its `kCGWindowSharingState`.
public enum WindowSharingFilter {
    /// State 0 means the app opted the window out of sharing, but macOS also reports 0 for every other app's window to a
    /// client without Screen Recording (measured on macOS 27.2: 204 of 206 windows). Without the grant the answer says
    /// nothing, so the window stays; dropping it made `list-windows` empty and get-app-state fail with window_not_found.
    public static func keeps(sharingState: Int?, screenCaptureGranted: Bool) -> Bool {
        sharingState != 0 || !screenCaptureGranted
    }
}
