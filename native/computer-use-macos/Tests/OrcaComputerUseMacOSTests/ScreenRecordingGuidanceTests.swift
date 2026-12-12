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

    func testGuidanceNamesBothEntriesWithoutSayingWhichOneMacOSConsults() {
        let message = ScreenRecordingGuidance.screenshotUnavailable(subject)
        XCTAssertTrue(message.contains("grant it to \"Orca\" (com.stablyai.orca, team KHD36T7C97) and to \"Orca Computer Use\""))
        XCTAssertTrue(message.contains("remove \"Orca\" and \"Orca Computer Use\" from the list"))
        XCTAssertTrue(message.contains("tccutil reset ScreenCapture com.stablyai.orca`"))
        XCTAssertFalse(message.contains("macOS checks"))
    }

    func testAStandaloneHelperIsTheOnlyEntryToGrant() {
        let helper = ScreenRecordingSubject(
            appURL: URL(fileURLWithPath: "/tmp/Orca Computer Use.app"),
            name: "Orca Computer Use",
            bundleId: "com.stablyai.orca.computer-use",
            teamId: nil,
            isEnclosingApp: false
        )
        let message = ScreenRecordingGuidance.screenshotUnavailable(helper)
        XCTAssertFalse(message.contains(" and to \""))
        XCTAssertTrue(message.contains("remove \"Orca Computer Use\" from the list"))
    }

    func testHintOffersNoResetCommandWithoutABundleId() {
        let bare = ScreenRecordingSubject(
            appURL: URL(fileURLWithPath: "/tmp/Orca.app"), name: "Orca", bundleId: nil, teamId: nil, isEnclosingApp: true
        )
        XCTAssertFalse(ScreenRecordingGuidance.resetHint(bare).contains("tccutil"))
    }
}
