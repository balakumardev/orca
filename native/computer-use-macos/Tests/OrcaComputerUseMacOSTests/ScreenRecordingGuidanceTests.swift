import Foundation
@testable import OrcaComputerUseMacOSCore
import XCTest

final class ScreenRecordingGuidanceTests: XCTestCase {
    private let subject = ScreenRecordingSubject(
        appURL: URL(fileURLWithPath: "/Applications/Orca.app"),
        name: "Orca",
        bundleId: "com.stablyai.orca",
        teamId: "KHD36T7C97",
        isEnclosingApp: true
    )

    func testHintCoversAStaleRowWithoutNamingWhichEntryMacOSConsults() {
        let message = ScreenRecordingGuidance.screenshotUnavailable(subject)
        XCTAssertTrue(message.contains("grant it to \"Orca\" (com.stablyai.orca, team KHD36T7C97)"))
        XCTAssertTrue(message.contains("while \"Orca Computer Use\" is already on, remove the \"Orca\" entry"))
        XCTAssertTrue(message.contains("tccutil reset ScreenCapture com.stablyai.orca`"))
        XCTAssertFalse(message.contains("macOS checks"))
    }

    func testHintOffersNoResetCommandWithoutABundleId() {
        let bare = ScreenRecordingSubject(
            appURL: URL(fileURLWithPath: "/tmp/Orca.app"), name: "Orca", bundleId: nil, teamId: nil, isEnclosingApp: true
        )
        XCTAssertFalse(ScreenRecordingGuidance.resetHint(bare).contains("tccutil"))
    }
}
