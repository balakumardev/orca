import Foundation
import Security

/// The app a Screen Recording hint points at first: the app that contains this helper.
///
/// On macOS 27.2 tccd judged a nested helper against the enclosing app's row ("Failed to match existing code requirement
/// for subject com.stablyai.orca"), so a row for the helper alone changed nothing. That is one Mac and one macOS version:
/// hints name this app and the helper, and never claim which of the two entries macOS consults.
public struct ScreenRecordingSubject: Equatable, Sendable {
    public let appURL: URL
    public let name: String
    public let bundleId: String?
    public let teamId: String?
    /// False when the helper is not nested in an app, so it is its own subject.
    public let isEnclosingApp: Bool
    /// The helper's own bundle id when it is nested, so a stale row on either entry can be reset by id.
    public let helperBundleId: String?

    public init(
        appURL: URL,
        name: String,
        bundleId: String?,
        teamId: String?,
        isEnclosingApp: Bool,
        helperBundleId: String? = nil
    ) {
        self.appURL = appURL
        self.name = name
        self.bundleId = bundleId
        self.teamId = teamId
        self.isEnclosingApp = isEnclosingApp
        self.helperBundleId = helperBundleId
    }

    /// `Orca.app/Contents/Resources/Helper.app` gives `Orca.app`; any other layout (a dev build, a bare helper) gives nil.
    public static func enclosingApplicationURL(
        ofHelperAt helperURL: URL,
        isApplicationBundle: (URL) -> Bool = hasInfoPlist
    ) -> URL? {
        let resources = helperURL.deletingLastPathComponent()
        let contents = resources.deletingLastPathComponent()
        let application = contents.deletingLastPathComponent()
        guard helperURL.pathExtension == "app",
              resources.lastPathComponent == "Resources",
              contents.lastPathComponent == "Contents",
              application.pathExtension == "app",
              isApplicationBundle(application)
        else {
            return nil
        }
        return application
    }

    public static func resolve(
        helperURL: URL,
        teamIdentifier: (URL) -> String? = ApplicationTeamIdentifier.read(at:),
        isApplicationBundle: (URL) -> Bool = hasInfoPlist
    ) -> ScreenRecordingSubject {
        let enclosing = enclosingApplicationURL(ofHelperAt: helperURL, isApplicationBundle: isApplicationBundle)
        let appURL = enclosing ?? helperURL
        let info = Bundle(url: appURL)?.infoDictionary
        let displayName = (info?["CFBundleDisplayName"] as? String) ?? (info?["CFBundleName"] as? String)
        return ScreenRecordingSubject(
            appURL: appURL,
            name: displayName ?? appURL.deletingPathExtension().lastPathComponent,
            bundleId: info?["CFBundleIdentifier"] as? String,
            teamId: teamIdentifier(appURL),
            isEnclosingApp: enclosing != nil,
            helperBundleId: enclosing != nil ? Bundle(url: helperURL)?.bundleIdentifier : nil
        )
    }

    /// The `screenCaptureSubject` object of `--permission-status`; the app reads it to tell the user which entry to grant.
    public func statusJSON() -> String {
        var object: [String: Any] = ["name": name, "enclosingApp": isEnclosingApp]
        object["bundleId"] = bundleId
        object["teamId"] = teamId
        object["helperBundleId"] = helperBundleId
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
              let text = String(data: data, encoding: .utf8)
        else {
            return "null"
        }
        return text
    }

    public static func hasInfoPlist(_ url: URL) -> Bool {
        FileManager.default.fileExists(atPath: url.appendingPathComponent("Contents/Info.plist").path)
    }
}

public enum ApplicationTeamIdentifier {
    /// The Team ID the bundle is signed with, or nil when it is unsigned, ad-hoc signed or unreadable.
    public static func read(at appURL: URL) -> String? {
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(appURL as CFURL, [], &code) == errSecSuccess, let code else {
            return nil
        }
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let dictionary = info as? [String: Any],
              let team = dictionary[kSecCodeInfoTeamIdentifier as String] as? String,
              !team.isEmpty
        else {
            return nil
        }
        return team
    }
}
