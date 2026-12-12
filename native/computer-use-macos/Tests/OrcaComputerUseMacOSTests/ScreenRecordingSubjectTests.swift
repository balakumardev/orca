import Foundation
@testable import OrcaComputerUseMacOSCore
import XCTest

final class ScreenRecordingSubjectTests: XCTestCase {
    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("screen-recording-subject-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func makeBundle(at url: URL, bundleId: String, name: String) throws {
        try FileManager.default.createDirectory(at: url.appendingPathComponent("Contents"), withIntermediateDirectories: true)
        let plist: [String: Any] = ["CFBundleIdentifier": bundleId, "CFBundleName": name]
        try (plist as NSDictionary).write(to: url.appendingPathComponent("Contents/Info.plist"))
    }

    private func makeNestedHelper() throws -> (app: URL, helper: URL) {
        let app = root.appendingPathComponent("Orca.app")
        let helper = app.appendingPathComponent("Contents/Resources/Orca Computer Use.app")
        try makeBundle(at: app, bundleId: "com.stablyai.orca", name: "Orca")
        try makeBundle(at: helper, bundleId: "com.stablyai.orca.computer-use", name: "Orca Computer Use")
        return (app, helper)
    }

    func testNestedHelperIsJudgedAsTheEnclosingApp() throws {
        let (app, helper) = try makeNestedHelper()
        let subject = ScreenRecordingSubject.resolve(helperURL: helper, teamIdentifier: { _ in "KHD36T7C97" })
        XCTAssertEqual(subject.appURL.path, app.path)
        XCTAssertEqual(subject.name, "Orca")
        XCTAssertEqual(subject.bundleId, "com.stablyai.orca")
        XCTAssertEqual(subject.teamId, "KHD36T7C97")
        XCTAssertTrue(subject.isEnclosingApp)
    }

    func testTeamIsReadFromTheSubjectNotTheHelper() throws {
        let (app, helper) = try makeNestedHelper()
        var asked: [URL] = []
        _ = ScreenRecordingSubject.resolve(helperURL: helper, teamIdentifier: { url in
            asked.append(url)
            return nil
        })
        XCTAssertEqual(asked.map(\.path), [app.path])
    }

    func testHelperOutsideAnAppIsItsOwnSubject() throws {
        let helper = root.appendingPathComponent("Orca Computer Use.app")
        try makeBundle(at: helper, bundleId: "com.stablyai.orca.computer-use", name: "Orca Computer Use")
        let subject = ScreenRecordingSubject.resolve(helperURL: helper, teamIdentifier: { _ in nil })
        XCTAssertEqual(subject.appURL.path, helper.path)
        XCTAssertEqual(subject.bundleId, "com.stablyai.orca.computer-use")
        XCTAssertNil(subject.helperBundleId)
        XCTAssertFalse(subject.isEnclosingApp)
    }

    func testFolderNamedLikeAnAppWithoutABundleIsNotTheEnclosingApp() throws {
        let helper = root.appendingPathComponent("Fake.app/Contents/Resources/Orca Computer Use.app")
        try makeBundle(at: helper, bundleId: "com.stablyai.orca.computer-use", name: "Orca Computer Use")
        XCTAssertNil(ScreenRecordingSubject.enclosingApplicationURL(ofHelperAt: helper))
    }

    func testResetCommandsCoverTheSubjectAndTheHelperBundle() throws {
        let (_, helper) = try makeNestedHelper()
        let subject = ScreenRecordingSubject.resolve(helperURL: helper, teamIdentifier: { _ in "KHD36T7C97" })
        XCTAssertEqual(subject.helperBundleId, "com.stablyai.orca.computer-use")
        let message = ScreenRecordingGuidance.screenshotUnavailable(subject)
        XCTAssertTrue(message.contains("tccutil reset ScreenCapture com.stablyai.orca`"))
        XCTAssertTrue(message.contains("tccutil reset ScreenCapture com.stablyai.orca.computer-use`"))
        XCTAssertTrue(message.contains("team KHD36T7C97"))
    }

    func testStatusJSONCarriesTheEntryToGrant() throws {
        let (_, helper) = try makeNestedHelper()
        let subject = ScreenRecordingSubject.resolve(helperURL: helper, teamIdentifier: { _ in "KHD36T7C97" })
        let data = try XCTUnwrap(subject.statusJSON().data(using: .utf8))
        let object = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(object["bundleId"] as? String, "com.stablyai.orca")
        XCTAssertEqual(object["helperBundleId"] as? String, "com.stablyai.orca.computer-use")
        XCTAssertEqual(object["teamId"] as? String, "KHD36T7C97")
        XCTAssertEqual(object["enclosingApp"] as? Bool, true)
    }
}
