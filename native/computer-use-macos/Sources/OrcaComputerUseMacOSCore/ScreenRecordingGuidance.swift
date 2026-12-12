import Foundation

/// What the helper tells an agent or the user when Screen Recording is missing; always names the entry to grant and how to reset it.
public enum ScreenRecordingGuidance {
    public static func entryLabel(_ subject: ScreenRecordingSubject) -> String {
        let details = [subject.bundleId, subject.teamId.map { "team \($0)" }].compactMap { $0 }
        return details.isEmpty ? "\"\(subject.name)\"" : "\"\(subject.name)\" (\(details.joined(separator: ", ")))"
    }

    private static let helperName = "Orca Computer Use"

    /// A toggle that is already on does nothing: macOS stores the code requirement when the row is created.
    /// Both entries are named because which one macOS consults was measured on one macOS version only.
    public static func resetHint(_ subject: ScreenRecordingSubject) -> String {
        let commands = [subject.bundleId, subject.helperBundleId].compactMap { $0 }.map { "`tccutil reset ScreenCapture \($0)`" }
        let command = commands.isEmpty ? "" : " or run \(commands.joined(separator: " and "))"
        let entries = subject.isEnclosingApp ? "\"\(subject.name)\" and \"\(helperName)\"" : "\"\(subject.name)\""
        return "If it stays not granted although the toggle is on, remove \(entries) from the list in System Settings > Privacy & Security > Screen & System Audio Recording (a toggle does nothing: macOS stores the code requirement when the row is created)\(command), then grant again. Choose Later on Quit & Reopen."
    }

    public static func notGranted(_ subject: ScreenRecordingSubject) -> String {
        let alsoHelper = subject.isEnclosingApp ? " and to \"\(helperName)\"" : ""
        return "Screen Recording is not granted; grant it to \(entryLabel(subject))\(alsoHelper)."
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
