import Foundation
import AppKit
import CoreGraphics
import Carbon.HIToolbox

/// CoreGraphics native keyboard controller supporting hotkeys, key presses, and Unicode-safe text entry.
public final class KeyboardControlService: @unchecked Sendable {
    public static let shared = KeyboardControlService()

    private let keyCodeMap: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
        "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
        "return": 36, "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42,
        ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50,
        "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
        "left": 123, "right": 124, "down": 125, "up": 126,
        "pageup": 116, "pagedown": 121
    ]

    private init() {}

    @discardableResult
    public func pressHotkey(_ combo: String) -> Bool {
        let gate = UnifiedComputerControlKernel.shared.preflightControlGate(action: "keyboard_hotkey(\(combo))")
        guard gate.allowed else { return false }

        let parts = combo.lowercased()
            .split(separator: "+")
            .map { String($0).trimmingCharacters(in: .whitespaces) }
        var flags: CGEventFlags = []
        var keyName = ""
        for p in parts {
            switch p {
            case "cmd", "command", "meta": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "alt", "opt", "option": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            default: keyName = p
            }
        }
        guard let code = keyCodeMap[keyName] else { return false }
        let src = CGEventSource(stateID: .hidSystemState)
        UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
        if let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true) {
            down.flags = flags
            down.post(tap: .cghidEventTap)
        }
        usleep(28_000)
        UnifiedComputerControlKernel.shared.markSyntheticAgentEvent()
        if let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) {
            up.flags = flags
            up.post(tap: .cghidEventTap)
        }
        return true
    }

    public func typeText(_ text: String, pressEnter: Bool = false) {
        let gate = UnifiedComputerControlKernel.shared.preflightControlGate(
            action: "keyboard_type",
            isTextEntry: true,
            textLength: text.count
        )
        guard gate.allowed else { return }

        let setClipboard = {
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(text, forType: .string)
        }
        if Thread.isMainThread {
            setClipboard()
        } else {
            DispatchQueue.main.sync(execute: setClipboard)
        }
        usleep(38_000)
        _ = pressHotkey("cmd+v")
        if pressEnter {
            usleep(85_000)
            _ = pressHotkey("return")
        }
    }
}
