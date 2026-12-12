import Foundation

/// What the helper tells an agent or the user when Screen Recording is missing; always names the entry macOS checks.
public enum ScreenRecordingGuidance {
    public static func entryLabel(_ subject: ScreenRecordingSubject) -> String {
        let details = [subject.bundleId, subject.teamId.map { "team \($0)" }].compactMap { $0 }
        return details.isEmpty ? "\"\(subject.name)\"" : "\"\(subject.name)\" (\(details.joined(separator: ", ")))"
    }

    /// A toggle that is already on does nothing: macOS stores the code requirement when the row is created.
    public static func resetHint(_ subject: ScreenRecordingSubject) -> String {
        let command = subject.bundleId.map { " or run `tccutil reset ScreenCapture \($0)`" } ?? ""
        return "If its toggle is already on, remove the entry in System Settings > Privacy & Security > Screen & System Audio Recording\(command), then grant again; choose Later if macOS offers Quit & Reopen."
    }

    public static func notGranted(_ subject: ScreenRecordingSubject) -> String {
        let base = "Screen Recording is not granted for \(entryLabel(subject))."
        guard subject.isEnclosingApp else {
            return base
        }
        return "\(base) macOS checks the app that contains Orca Computer Use, not Orca Computer Use itself."
    }

    public static func screenshotUnavailable(_ subject: ScreenRecordingSubject) -> String {
        "\(notGranted(subject)) \(resetHint(subject)) Pass --no-screenshot to inspect accessibility state only."
    }

    public static func windowsHidden(appName: String, _ subject: ScreenRecordingSubject) -> String {
        "\(notGranted(subject)) Without it macOS hides other apps' windows from Orca Computer Use, so app '\(appName)' shows no window. \(resetHint(subject))"
    }

    public static func windowListDegraded(_ subject: ScreenRecordingSubject) -> String {
        "\(notGranted(subject)) macOS hides window titles and sharing state without it, so window titles are empty and the window list is unfiltered. \(resetHint(subject))"
    }
}
