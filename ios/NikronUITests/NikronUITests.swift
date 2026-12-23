import XCTest

@MainActor
final class NikronUITests: XCTestCase {
    private func snap(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testShootFromCameraToEditor() {
        journey(.light, original: true)
    }
    func testShootInDarkMode() {
        journey(.dark, original: false)
    }

    private func journey(_ look: XCUIDevice.Appearance, original: Bool) {
        continueAfterFailure = false
        XCUIDevice.shared.appearance = look
        let tag = look == .dark ? "oscuro" : "claro", app = XCUIApplication()
        // La app recuerda este ajuste: se fija aquí para que una prueba no dependa de la otra.
        app.launchArguments = ["-guardarOriginal", original ? "YES" : "NO"]
        app.launch()
        let open = app.webViews.buttons["Cámara"].firstMatch
        XCTAssertTrue(open.waitForExistence(timeout: 90))
        snap("1-editor-\(tag)")
        open.tap()
        let shoot = app.buttons["disparo"]
        XCTAssertTrue(shoot.waitForExistence(timeout: 20))
        let chosen = app.buttons["Terciopelo"].firstMatch
        XCTAssertTrue(chosen.waitForExistence(timeout: 10))
        chosen.tap()
        sleep(4)
        snap("2-auto-\(tag)")
        app.buttons["modo-manual"].tap()
        app.sliders["dial"].adjust(toNormalizedSliderPosition: 0.6)
        sleep(1)
        XCTAssertNotEqual(app.buttons["ISO"].value as? String, "Auto")
        snap("3-manual-\(tag)")
        shoot.tap()
        if original {
            // Primera vez: iOS pide permiso para guardar en Fotos.
            let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
            if alert.waitForExistence(timeout: 30) { alert.buttons.element(boundBy: alert.buttons.count - 1).tap() }
        }
        XCTAssertTrue(app.webViews.buttons["Guardar"].firstMatch.waitForExistence(timeout: 30))
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: shoot)
        waitForExpectations(timeout: 120)
        XCTAssertFalse(app.alerts.firstMatch.exists, "La cámara ha avisado de un problema")
        sleep(2)
        snap("4-foto-\(tag)")
    }
}
