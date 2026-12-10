import XCTest

final class ServerConfigurationTests: XCTestCase {
    @MainActor
    func testValidationFailureRecoveryAndPersistentServer() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let address = app.textFields["https://music.example.com/"]
        XCTAssertTrue(address.waitForExistence(timeout: 10), "Run on a fresh simulator; no server should be configured initially.")

        replaceShortAddress(address, with: "http://x/")
        app.buttons["连接"].tap()
        let validation = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "请输入可从 iPhone 访问的 HTTPS 服务器根地址")).firstMatch
        XCTAssertTrue(validation.waitForExistence(timeout: 5))
        XCTAssertTrue(address.exists)
        XCTAssertFalse(app.buttons["服务器"].exists)
        XCTAssertEqual(address.value as? String, "http://x/")

        replaceShortAddress(address, with: "https://u:p@x/")
        app.buttons["连接"].tap()
        XCTAssertTrue(validation.exists)
        XCTAssertTrue(address.exists)
        XCTAssertFalse(app.buttons["服务器"].exists)
        XCTAssertEqual(address.value as? String, "https://u:p@x/")

        // Loopback port 1 is intentionally unavailable. No account, public server,
        // certificate bypass, launch argument or product-side test hook is used.
        let unreachable = "https://127.0.0.1:1/"
        replaceShortAddress(address, with: unreachable)
        app.buttons["连接"].tap()
        let failure = app.staticTexts["无法连接播放器"]
        XCTAssertTrue(failure.waitForExistence(timeout: 30))
        XCTAssertTrue(app.buttons["重试"].isHittable)
        app.buttons["重试"].tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 30))
        let change = app.buttons["更换服务器地址"]
        XCTAssertTrue(change.isHittable)
        change.tap()
        XCTAssertTrue(address.waitForExistence(timeout: 5))
        XCTAssertEqual(address.value as? String, unreachable)
        app.buttons["取消"].tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 5))

        app.terminate()
        app.launch()
        XCTAssertTrue(failure.waitForExistence(timeout: 30))
        app.buttons["更换服务器地址"].tap()
        XCTAssertTrue(address.waitForExistence(timeout: 5))
        XCTAssertEqual(address.value as? String, unreachable, "UserDefaults must survive process termination without resetting the server.")
        app.buttons["取消"].tap()
    }

    @MainActor
    private func replaceShortAddress(_ field: XCUIElement, with replacement: String) {
        XCTAssertTrue(field.isHittable)
        // These short URLs fit in the field. Tapping its trailing empty area puts
        // the caret at the end, avoiding localized Select All menu assumptions.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        let value = field.value as? String ?? ""
        if value != "https://music.example.com/" {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        field.typeText(replacement)
        XCTAssertEqual(field.value as? String, replacement)
    }
}
