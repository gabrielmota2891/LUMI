import XCTest

final class NikronUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    private func snap(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testShootFromCameraToEditor() {
        run(.light)
    }
    func testShootInDarkMode() {
        run(.dark)
    }

    @MainActor private func run(_ look: XCUIDevice.Appearance) {
        XCUIDevice.shared.appearance = look
        let tag = look == .dark ? "oscuro" : "claro", app = XCUIApplication()
        // Aceptar los permisos del sistema cuando salgan.
        addUIInterruptionMonitor(withDescription: "permisos") { alert in
            let b = alert.buttons.element(boundBy: alert.buttons.count - 1)
            if b.exists { b.tap(); return true }
            return false
        }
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
        app.buttons["Guardar también el original sin filtro en Fotos"].tap() // sin original: no pide permiso
        shoot.tap()
        XCTAssertTrue(app.webViews.buttons["Guardar"].firstMatch.waitForExistence(timeout: 30))
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: shoot)
        waitForExpectations(timeout: 60)
        sleep(2)
        snap("4-foto-\(tag)")
    }
}
