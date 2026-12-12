import Foundation

/// What the helper tells an agent or the user when Screen Recording is missing; always names the entry to grant and how to reset it.
public enum ScreenRecordingGuidance {
    public static func entryLabel(_ subject: ScreenRecordingSubject) -> String {
        let details = [subject.bundleId, subject.teamId.map { "team \($0)" }].compactMap { $0 }
        return details.isEmpty ? "\"\(subject.name)\"" : "\"\(subject.name)\" (\(details.joined(separator: ", ")))"
    }

    /// A toggle that is already on does nothing: macOS stores the code requirement when the row is created.
    /// The text does not say which entry macOS consults, because that is measured on one macOS version only.
    public static func resetHint(_ subject: ScreenRecordingSubject) -> String {
        let command = subject.bundleId.map { " or run `tccutil reset ScreenCapture \($0)`" } ?? ""
        let stillOff = subject.isEnclosingApp ? "while \"Orca Computer Use\" is already on" : "although its toggle is on"
        return "If it stays not granted \(stillOff), remove the \"\(subject.name)\" entry in System Settings > Privacy & Security > Screen & System Audio Recording (a toggle does nothing: macOS stores the code requirement when the row is created)\(command), then grant again. Choose Later on Quit & Reopen."
    }

    public static func notGranted(_ subject: ScreenRecordingSubject) -> String {
        "Screen Recording is not granted; grant it to \(entryLabel(subject))."
    }

    public static func screenshotUnavailable(_ subject: ScreenRecordingSubject) -> String {
        "\(notGranted(subject)) \(resetHint(subject)) Pass --no-screenshot to inspect accessibility state only."
    }

    public static func windowsHidden(appName: String, _ subject: ScreenRecordingSubject) -> String {
        "\(notGranted(subject)) Without it macOS can hide other apps' windows from Orca Computer Use, so app '\(appName)' shows no window. \(resetHint(subject))"
    }

    public static func windowListDegraded(_ subject: ScreenRecordingSubject) -> String {
        "\(notGranted(subject)) Without it macOS can hide window titles and sharing state, so titles may be empty and the window list is unfiltered. \(resetHint(subject))"
    }
}
