import Foundation
@testable import OrcaComputerUseMacOSCore
import XCTest

final class WindowSharingFilterTests: XCTestCase {
    func testUnsharedWindowIsDroppedOnlyWhenTheGrantMakesTheStateTrustworthy() {
        XCTAssertFalse(WindowSharingFilter.keeps(sharingState: 0, screenCaptureGranted: true))
        XCTAssertTrue(WindowSharingFilter.keeps(sharingState: 0, screenCaptureGranted: false))
    }

    func testSharedOrUnreportedWindowsAreAlwaysKept() {
        for granted in [true, false] {
            XCTAssertTrue(WindowSharingFilter.keeps(sharingState: nil, screenCaptureGranted: granted))
            XCTAssertTrue(WindowSharingFilter.keeps(sharingState: 1, screenCaptureGranted: granted))
            XCTAssertTrue(WindowSharingFilter.keeps(sharingState: 2, screenCaptureGranted: granted))
        }
    }

    func testHiddenWindowsErrorNamesTheAppAndTheEntryToReset() {
        let subject = ScreenRecordingSubject(
            appURL: URL(fileURLWithPath: "/Applications/Orca.app"),
            name: "Orca",
            bundleId: "com.stablyai.orca",
            teamId: "KHD36T7C97",
            isEnclosingApp: true
        )
        let message = ScreenRecordingGuidance.windowsHidden(appName: "Finder", subject)
        XCTAssertTrue(message.contains("app 'Finder'"))
        XCTAssertTrue(message.contains("team KHD36T7C97"))
        XCTAssertTrue(message.contains("tccutil reset ScreenCapture com.stablyai.orca`"))
    }
}
