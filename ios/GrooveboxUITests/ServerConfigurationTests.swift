import XCTest

final class ServerConfigurationTests: XCTestCase {
    override func tearDownWithError() throws {
        if let run = testRun, run.failureCount > 0 {
            let app = XCUIApplication()
            print("[ServerConfigurationTests] Failure accessibility hierarchy:\n" + app.debugDescription)
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "Server configuration failure screen"
            screenshot.lifetime = .keepAlways
            add(screenshot)
        }
        try super.tearDownWithError()
    }

    @MainActor
    func testValidationFailureRecoveryAndPersistentServer() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        app.tabBars.buttons["服务器"].tap()
        let address = app.textFields["https://music.example.com/"]
        XCTAssertTrue(address.waitForExistence(timeout: 10), "Run on a fresh simulator; no server should be configured initially.")

        replaceShortAddress(address, with: "http://x/")
        app.buttons["连接"].tap()
        let validation = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "请输入可从 iPhone 访问的 HTTPS 服务器根地址")).firstMatch
        XCTAssertTrue(validation.waitForExistence(timeout: 5))
        XCTAssertTrue(address.exists)
        XCTAssertFalse(app.buttons["本地下载"].exists)
        XCTAssertEqual(address.value as? String, "http://x/")

        replaceShortAddress(address, with: "https://u:p@x/")
        app.buttons["连接"].tap()
        XCTAssertTrue(validation.exists)
        XCTAssertTrue(address.exists)
        XCTAssertFalse(app.buttons["本地下载"].exists)
        XCTAssertEqual(address.value as? String, "https://u:p@x/")

        let blocked = "https://127.0.0.1:1/"
        replaceShortAddress(address, with: blocked)
        app.buttons["连接"].tap()
        let blockedValidation = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "此端口被 Web 标准禁用")).firstMatch
        XCTAssertTrue(blockedValidation.waitForExistence(timeout: 5))
        XCTAssertTrue(address.exists)
        XCTAssertFalse(app.buttons["本地下载"].exists)
        XCTAssertEqual(address.value as? String, blocked)

        // CI verifies this ordinary high loopback port is not listening. Port 1
        // is a Fetch bad port and is tested above as a configuration rejection.
        // No account, public server, certificate bypass or test hook is used.
        let unreachable = "https://127.0.0.1:65534/"
        replaceShortAddress(address, with: unreachable)
        app.buttons["连接"].tap()
        let retry = app.buttons["重试"]
        XCTAssertTrue(retry.waitForExistence(timeout: 30), "The error page must expose its recovery action before checking the title accessibility bridge.")
        XCTAssertTrue(retry.isHittable)
        let failure = app.descendants(matching: .any)["server-error-title"]
        XCTAssertTrue(failure.waitForExistence(timeout: 30))
        XCTAssertTrue(failure.label.contains("无法连接播放器"))
        XCTAssertTrue(app.buttons["重试"].isHittable)
        app.buttons["重试"].tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 30))
        XCTAssertTrue(failure.label.contains("无法连接播放器"))
        let change = app.buttons["更换服务器地址"]
        XCTAssertTrue(change.isHittable)
        change.tap()
        XCTAssertTrue(address.waitForExistence(timeout: 5))
        XCTAssertEqual(address.value as? String, unreachable)
        app.buttons["取消"].tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 5))

        app.terminate()
        app.launch()
        app.tabBars.buttons["服务器"].tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 30))
        XCTAssertTrue(failure.label.contains("无法连接播放器"))
        app.buttons["更换服务器地址"].tap()
        XCTAssertTrue(address.waitForExistence(timeout: 5))
        XCTAssertEqual(address.value as? String, unreachable, "UserDefaults must survive process termination without resetting the server.")
        app.buttons["取消"].tap()
    }

    @MainActor
    private func replaceShortAddress(_ field: XCUIElement, with replacement: String) {
        XCTAssertTrue(field.isHittable)
        // Tap the actual element, not its trailing Form-row whitespace: the
        // latter may be hittable without giving the UITextField keyboard focus.
        field.tap()
        let value = field.value as? String ?? ""
        if value != "https://music.example.com/" {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        field.typeText(replacement)
        XCTAssertEqual(field.value as? String, replacement)
    }
}
