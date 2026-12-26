import Foundation
import AppKit
import CoreGraphics

/// CoreGraphics native mouse controller with smooth Bézier cursor motion, click/double-click/right-click, drag, and scroll.
/// Cooperates with user takeover detection so physical mouse overrides immediately abort agent control.
public final class MouseControlService: @unchecked Sendable {
    public static let shared = MouseControlService()

    public var onSyntheticMove: (() -> Void)?

    private init() {}

    public func displayBounds() -> CGRect {
        NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
    }

    public func currentLocation() -> CGPoint {
        CGEvent(source: nil)?.location ?? CGPoint(x: 640, y: 400)
    }

    public func moveSmoothly(to target: CGPoint, steps requestedSteps: Int = 0) {
        let gate = UnifiedComputerControlKernel.shared.preflightControlGate(action: "mouse_move(\(Int(target.x)),\(Int(target.y)))")
        guard gate.allowed else { return }

        let start = currentLocation()
        let dx = target.x - start.x
        let dy = target.y - start.y
        let dist = hypot(dx, dy)
        if dist < 2.0 {
            onSyntheticMove?()
            CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: target, mouseButton: .left)?.post(tap: .cghidEventTap)
            return
        }

        let steps = requestedSteps > 0 ? requestedSteps : max(12, min(28, Int(dist / 28.0)))
        let arcOffset = min(20.0, dist * 0.05)
        let invDist = 1.0 / dist
        let ctrl = CGPoint(
            x: (start.x + target.x) * 0.5 - dy * invDist * arcOffset,
            y: (start.y + target.y) * 0.5 + dx * invDist * arcOffset
        )

        for i in 1...steps {
            if JarvisSafetyAndPrivacyGate.shared.isKillSwitchActive || JarvisSafetyAndPrivacyGate.shared.isPausedByHuman {
                return
            }
            let raw = Double(i) / Double(steps)
            let t = 1.0 - pow(1.0 - raw, 3.0)
            let omt = 1.0 - t
            let pt = CGPoint(
                x: omt * omt * start.x + 2.0 * omt * t * ctrl.x + t * t * target.x,
                y: omt * omt * start.y + 2.0 * omt * t * ctrl.y + t * t * target.y
            )
            UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
            onSyntheticMove?()
            CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(6000)
        }
    }

    public func click(at point: CGPoint, doubleClick: Bool = false, rightClick: Bool = false) {
        let gate = UnifiedComputerControlKernel.shared.preflightControlGate(action: "mouse_click(\(Int(point.x)),\(Int(point.y)),double:\(doubleClick),right:\(rightClick))")
        guard gate.allowed else { return }

        moveSmoothly(to: point, steps: 10)
        usleep(22_000)
        let downType: CGEventType = rightClick ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = rightClick ? .rightMouseUp : .leftMouseUp
        let button: CGMouseButton = rightClick ? .right : .left
        let clicks = doubleClick ? 2 : 1

        for c in 1...clicks {
            if JarvisSafetyAndPrivacyGate.shared.isKillSwitchActive || JarvisSafetyAndPrivacyGate.shared.isPausedByHuman {
                return
            }
            UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
            onSyntheticMove?()
            if let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: point, mouseButton: button) {
                down.setIntegerValueField(.mouseEventClickState, value: Int64(c))
                down.post(tap: .cghidEventTap)
            }
            usleep(32_000)
            UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
            if let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: point, mouseButton: button) {
                up.setIntegerValueField(.mouseEventClickState, value: Int64(c))
                up.post(tap: .cghidEventTap)
            }
            if c < clicks { usleep(45_000) }
        }
    }

    public func drag(from start: CGPoint, to end: CGPoint) {
        let gate = UnifiedComputerControlKernel.shared.preflightControlGate(action: "mouse_drag(\(Int(start.x)),\(Int(start.y))->\(Int(end.x)),\(Int(end.y)))")
        guard gate.allowed else { return }

        moveSmoothly(to: start, steps: 8)
        usleep(25_000)
        UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
        onSyntheticMove?()
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(25_000)
        let steps = max(14, min(28, Int(hypot(end.x - start.x, end.y - start.y) / 24.0)))
        for i in 1...steps {
            if JarvisSafetyAndPrivacyGate.shared.isKillSwitchActive || JarvisSafetyAndPrivacyGate.shared.isPausedByHuman {
                break
            }
            let t = 1.0 - pow(1.0 - Double(i) / Double(steps), 3.0)
            let p = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
            UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
            onSyntheticMove?()
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(7500)
        }
        UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
        onSyntheticMove?()
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: end, mouseButton: .left)?.post(tap: .cghidEventTap)
    }

    public func scroll(deltaY: Int32) {
        let gate = UnifiedComputerControlKernel.shared.preflightControlGate(action: "mouse_scroll(dy:\(deltaY))")
        guard gate.allowed else { return }
        CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: deltaY, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
    }
}
