import XCTest

final class NativeMusicTests: XCTestCase {
    @MainActor
    override func tearDownWithError() throws {
        if (testRun?.failureCount ?? 0) > 0 {
            let app = XCUIApplication()
            print("[NativeMusicTests] Failure accessibility hierarchy:\n" + app.debugDescription)
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "NativeMusic-failure"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
    }

    @MainActor
    func testLocalPlaybackSearchRemovalAndRestartWithoutServer() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        app.tabBars.buttons["本机音乐"].tap()
        let scan = app.buttons["native-scan-inbox"]
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        let libraryReady = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: scan)
        XCTAssertEqual(XCTWaiter.wait(for: [libraryReady], timeout: 10), .completed, "The independent library must finish opening before scanning.")
        XCTAssertTrue(scan.isEnabled)
        scan.tap()
        let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-track-"))
        // Menu identifiers have a different prefix; query the actual track buttons.
        let tracks = rows.matching(NSPredicate(format: "NOT (identifier BEGINSWITH %@)", "native-track-menu-"))
        XCTAssertTrue(tracks.firstMatch.waitForExistence(timeout: 15))
        XCTAssertEqual(tracks.count, 2)
        tracks.firstMatch.tap()
        waitForTitle("Native integration tone A", in: app)
        let elapsed = app.staticTexts["native-elapsed"]
        let clockMoves = XCTNSPredicateExpectation(predicate: NSPredicate { element, _ in
            guard let label = (element as? XCUIElement)?.label else { return false }
            let values = label.split(separator: ":").compactMap { Int($0) }
            return values.count == 2 && values[0] * 60 + values[1] > 0
        }, object: elapsed)
        XCTAssertEqual(XCTWaiter.wait(for: [clockMoves], timeout: 20), .completed, "A real native AVPlayer must advance the WAV clock.")
        let toggle = app.buttons["native-play-toggle"]
        XCTAssertEqual(toggle.value as? String, "正在播放")
        let beforeBackground = Self.seconds(elapsed.label)
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 4)
        app.activate()
        XCTAssertTrue(elapsed.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(Self.seconds(elapsed.label), beforeBackground + 2, "Native audio should continue while the simulator app is in the background.")
        XCTAssertEqual(toggle.value as? String, "正在播放")
        toggle.tap()
        XCTAssertEqual(toggle.value as? String, "已暂停")

        app.buttons["native-next"].tap()
        waitForTitle("Native integration tone B", in: app)
        app.buttons["native-previous"].tap()
        waitForTitle("Native integration tone A", in: app)
        if toggle.value as? String == "正在播放" { toggle.tap() }

        let search = app.textFields["native-search"]
        search.tap()
        search.typeText("no-match")
        XCTAssertEqual(tracks.count, 0)
        search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8))
        XCTAssertTrue(tracks.firstMatch.waitForExistence(timeout: 5))
        app.buttons["native-selection-toggle"].tap()
        app.buttons["native-select-all"].tap()
        XCTAssertEqual(tracks.matching(NSPredicate(format: "value == %@", "已选择")).count, 2)
        app.buttons["native-delete-selected"].tap()
        let confirm = app.buttons["删除本App副本"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        confirm.tap()
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in tracks.count == 0 }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 5), .completed, "Wait for the confirmation sheet and animated list deletion to finish.")
        XCTAssertEqual(tracks.count, 0)
        XCTAssertFalse(toggle.isEnabled)
        app.terminate()
        app.launch()
        app.tabBars.buttons["本机音乐"].tap()
        XCTAssertTrue(scan.waitForExistence(timeout: 10))
        XCTAssertEqual(tracks.count, 0, "Restart must not silently re-import the deleted copy from Inbox.")
        XCTAssertFalse(app.buttons["native-play-toggle"].isEnabled)
        XCTAssertFalse(app.staticTexts["native-storage-error"].exists)
    }

    private static func seconds(_ label: String) -> Int {
        let parts = label.split(separator: ":").compactMap { Int($0) }
        return parts.count == 2 ? parts[0] * 60 + parts[1] : -1
    }

    @MainActor
    private func waitForTitle(_ title: String, in app: XCUIApplication) {
        let playing = app.staticTexts["native-now-playing"]
        let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", title), object: playing)
        XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 5), .completed)
        XCTAssertEqual(playing.label, title)
    }
}
