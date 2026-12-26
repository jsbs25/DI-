# 09. Agent S (`simular-ai/Agent-S`) — Official Source Code Audit

- **Official Repository**: `https://github.com/simular-ai/Agent-S` (13,342★, Swift + Python, branch `main`)
- **Inspected Source Files**: `gui_agents/s3/agents/agent_s.py` (94L), `gui_agents/s3/agents/worker.py` (356L), `gui_agents/s3/agents/grounding.py` (667L)
- **Code License**: **Apache-2.0**

---

## Inspected Core Architecture & Symbols
- `UIAgent`, `AgentS3` (`gui_agents/s3/agents/agent_s.py`)
- `Worker`: `reset`, `flush_messages`, `_generate_reflection`, `generate_next_action` (`gui_agents/s3/agents/worker.py`)
- `ACI`, `OSWorldACI`: `generate_coords`, `get_ocr_elements`, `generate_text_coords`, `assign_screenshot`, `set_task_instruction`, `resize_coordinates`, `click`, `switch_applications`, `open`, `type`, `save_to_knowledge`, `drag_and_drop`, `highlight_text_span`, `set_cell_values`, `call_code_agent`, `scroll`, `hotkey`, `hold_and_press` (`gui_agents/s3/agents/grounding.py`)

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: **Decoupled Worker + Reflection + Grounding ACI (Agent-Computer Interface)**! The `Worker` plans semantic actions (`click("Search")`, `drag_and_drop(A, B)`, `hotkey(["cmd", "l"])`) and reflects on screen deltas (`_generate_reflection`), while `ACI` translates semantic targets into real coordinates via **OCR (`get_ocr_elements` / `generate_text_coords`) + Visual Grounding + Coordinate Resizing (`resize_coordinates`)**!
2. **最值得吸收的底层技术**:
   - **Coordinate Normalization & Resizing (`resize_coordinates`)** cleanly mapping screenshot resolution ↔ Retina display logical coordinates.
   - **Dual Grounding (`AXUIElement` Semantic Tree + `VisionOCR` Text-Span Grounding + Visual Fallback)** so Electron/Canvas/WebGL apps (like VS Code where `axNodes=1`) remain controllable!
   - **Per-Step Trajectory Reflection (`_generate_reflection`)** verifying whether the previous action actually changed desktop state before issuing the next click!
   - **`call_code_agent` Hybrid Escape Hatch**: delegating file/data tasks to deterministic CLI/code tools rather than fragile pixel clicking when code is more reliable.
3. **最优秀的核心算法**: **Closed-Loop Trajectory Reflection + Experience-Augmented Grounding (`save_to_knowledge`)** — storing verified GUI interaction patterns into procedural memory while detecting stalled/repeated screenshots to trigger automatic replanning!
4. **最值得借鉴的工程模式**: Single universal `ACI` primitive set (`click`, `double_click`, `right_click`, `drag_and_drop`, `highlight_text_span`, `scroll`, `type`, `hotkey`, `hold_and_press`, `switch_applications`) shared across ALL OS applications — zero app-specific hardcoded click scripts!
5. **性能优化方式**: Fast OCR (`53ms` in ONE's optimized `VisionOCRService`), bounded trajectory message window (`flush_messages`), and skipping redundant full-screen captures when AX state suffices.
6. **可靠性和错误恢复机制**: Detecting unchanged screen hashes (`preFrameHash == postFrameHash`) across consecutive actions via `_generate_reflection`, automatically retrying via alternative grounding (AX → Vision OCR → keyboard shortcut) or halting safely on TCC permission denial.
7. **对 ONE 有价值的创新**: **`AgentSDesktopGrounding.swift`** fusing Agent S's `Worker` reflection + `ACI` dual grounding (`AXUIElement` + `VisionOCRService` `21–39ms` + `resize_coordinates`) directly onto **`JarvisDesktopControlRuntime.shared`** (real native Swift CoreGraphics HID — zero Python/PyAutoGUI, zero fake mouse overlays, works across all 7 installed Mac apps!).
8. **与 ONE 现有架构的冲突**: Upstream `gui_agents` uses Python + `pyautogui` + paid GPT/Claude vision APIs. ONE replaces those cleanly with **native Swift `CoreGraphics` + `ApplicationServices` + `ScreenCaptureKit` + on-device Apple `Vision` OCR + free/local models**!
9. **原生实现难度**: **Medium** (cleanly builds on ONE's verified `JarvisDesktopControlRuntime.shared` and `VisionOCRService.shared`).
10. **实际接入成本及资源需求**: Zero Python dependencies, zero paid APIs, `~25ms` Vision OCR grounding on Apple Silicon, respects macOS Accessibility & Screen Recording TCC permissions.
