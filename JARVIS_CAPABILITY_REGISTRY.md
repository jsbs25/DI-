# JARVIS ULTIMATE — Capability Registry

Canonical inventory of verified executable capabilities, entry points, platform boundaries, and known limitations in **EARTH ONE v90.0.0 (`feature/jarvis-ultimate`)**.

---

## 1. Unified Identity & Single Authorities

| Authority | Canonical Symbol | Platform Scope |
| :--- | :--- | :--- |
| Assistant Identity | `JarvisIdentity.shared` (`com.earthone.jarvis.canonical`) | macOS + iOS contract |
| Task Dispatcher | `JarvisUnifiedDispatcher.shared` | macOS |
| Native Desktop Controller | `JarvisDesktopControlRuntime.shared` + `NativeCursorIntelligenceEngine.shared` | macOS (`#if os(macOS)`) |
| NLU & Coreference | `IntentUnderstandingEngine.shared` + `IntentEngine.shared` | macOS + shared schema |
| Full-Duplex Voice | `FullDuplexVoiceAgent.shared` + `VoiceInteractionService.shared` | macOS persistent / iOS foreground + AppIntents |
| Vision OCR | `VisionOCRService.shared` (`VNRecognizeTextRequest`, ZH/EN/AR) | macOS |
| Autonomous DAG Engine | `AutonomousTaskEngine.shared` | macOS |
| Tool Ecosystem | `UnifiedToolRegistry.shared` (15 domains, 19 typed descriptors) | macOS + backend alignment |
| Research & Knowledge Graph | `AutonomousResearchEngine.shared` + `KnowledgeGraphEngine.shared` (`PDFKit`) | macOS |
| 7-Tier Memory | `MemoryService.shared` | macOS + `OneMemoryKit` |
| Multi-Agent Orchestrator | `MultiAgentOrchestrator.shared` (10 roles) & `server/agentOrchestrator/roles.ts` (11 roles) | macOS + Backend/Web |
| Event-Driven Proactive Bus | `EventDrivenAgentEngine.shared` (`DispatchSource` + `NWPathMonitor`) | macOS |
| Model Gateway | `UnifiedModelGateway.shared` (`ONE_PAID_SERVICES_ALLOWED = false`) | macOS + `server/oneAi/` |
| Security Kernel | `SecurityKernel.shared` + `ExecutionGovernanceEngine.shared` | macOS + `OneSecurityKit` |

---

## 2. Unified Tool Registry (15 Covered Domains)

1. **Computer Use**: `desktop.observe`, `desktop.focus_app`, `desktop.vision_ocr`
2. **Browser**: `browser.read_tab`
3. **GitHub**: `github.audit_repo`
4. **FileSystem**: `fs.inspect`, `fs.delete_file` *(confirmation-gated)*
5. **Terminal**: `terminal.read_only_probe`
6. **Web Search**: `web.search`
7. **Document & PDF**: `doc.read_pdf` *(Apple PDFKit)*
8. **Mail**: `mail.send` *(confirmation-gated)*
9. **Calendar**: `calendar.summary`
10. **Voice**: `voice.status`
11. **Image**: `image.inspect`
12. **Video**: `video.inspect`
13. **Data Analysis**: `data.analyze`
14. **HTTP API**: `api.gateway_health`
15. **MCP**: `mcp.list_capabilities`

---

## 3. Native Apple 10-Kit Ecosystem (`native/ios/OneEcosystemKits/`)

| Kit | Purpose | Platform Honesty Boundary |
| :--- | :--- | :--- |
| `OneCoreKit` | Identity, platform enum, gateway config | iOS 17+ / iPadOS / macOS 14+ |
| `OneAIHubKit` | Free/local model route requests (`paidServicesAllowed=false`) | Shared |
| `OneAgentKit` | 10-specialist `OneAgentTaskEnvelope` contract | Shared |
| `OneMemoryKit` | 7-tier scoped `OneMemoryStore` actor | Shared (strict `夫妻001`/`夫妻002` check) |
| `OneToolKit` | Canonical platform-aware tool contracts | Shared |
| `OneComputerUseKit` | macOS local HID vs iOS remote relay contract | `#if os(macOS)` local HID only; iOS delegates to paired Mac |
| `OneVoiceKit` | Honest platform voice contract | macOS persistent; iOS foreground `AVAudioSession` + Siri `AppIntents` only (no false background always-on claim) |
| `OneSecurityKit` | Scope isolation & risk tier policies | Shared |
| `OneSyncKit` | Privacy-checked cross-device sync envelopes | Shared |
| `OneDesignSystem` | Native SwiftUI tokens (zero WebKit) | Shared |

---

## 4. Honest Platform & Hardware Limitations
- **iOS Background Listening**: Apple iOS suspends background microphone capture; `OneVoiceKit` explicitly documents foreground AudioSession + Siri AppIntents + push notifications instead of claiming unrestricted background listening.
- **Interactive Human Speech**: Automated suites verify physical 48kHz microphone capture, VAD RMS state transitions, and zero-drift audio ducking, while live spoken human wake-word / barge-in acceptance remains flagged `humanSpeechVerified=false` until verified interactively by the user in GUI.
- **macOS TCC Permissions**: JARVIS never bypasses macOS Accessibility, Screen Recording, Automation, or Microphone TCC permissions; missing permissions report `BLOCKED`.
