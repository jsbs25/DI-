# 08. OpenHands (`All-Hands-AI/OpenHands`) — Official Source Code Audit

- **Official Repositories**: `https://github.com/All-Hands-AI/OpenHands` (96,383★, TypeScript/Python, branch `main`) + modularized `OpenHands/software-agent-sdk`
- **Inspected Source Files**: `README.md` (241L), top-level & `src/` Agent Canvas structure
- **Code License**: **MIT**

---

## Inspected Core Architecture & Symbols
- Multi-repository separation:
  - `OpenHands/OpenHands`: **Agent Canvas** self-hosted control center (`src/api`, `src/components`, `src/hooks`, `src/services`) supporting local, Docker sandbox, and remote agent backends
  - `OpenHands/software-agent-sdk`: **Agent Server**, typed `Action → Observation` EventStream, conversation runtime, and tool sandboxes
  - `OpenHands/automation`: Scheduled & webhook-triggered engineering automations

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: Strict separation between **Control Plane (Agent Canvas)**, **Immutable Action–Observation EventStream**, and **Isolated Execution Runtime (Local Worktree / Docker Sandbox)** so every code edit, command, test run, and failure diagnosis is replayable and recoverable.
2. **最值得吸收的底层技术**: Typed `Action` (`ReadFile`, `SearchRepo`, `CreateBranch`, `ApplyPatch`, `RunTests`, `InspectDiff`) → `Observation` (`FileContent`, `SearchHits`, `TestReport`, `GitDiff`) loop with bounded retries and explicit sandbox boundaries.
3. **最优秀的核心算法**: **Test-Driven Failure Localization & Iterative Patch Verification** — running scoped tests before and after minimal patches, inspecting `git diff`, and refusing promotion when regression checks fail.
4. **最值得借鉴的工程模式**: Explicit multi-backend runtime abstraction (`local worktree` vs `docker sandbox`) and session-key-protected control server preventing unauthorized filesystem/LAN exposure.
5. **性能优化方式**: Incremental workspace indexing, targeted file-range editing instead of full-file rewrites, and bounded command timeouts.
6. **可靠性和错误恢复机制**: Event-sourced conversation/task persistence allowing crash recovery & exact replay from the last verified observation, plus hard refusal of destructive git commands (`push --force`, `reset --hard`, touching `main`).
7. **对 ONE 有价值的创新**: **`AutonomousDevEngine`** in `ONEJarvisCore` implementing an immutable `DevEventStream` (`Action → Observation`), real repository inspection, isolated `feat/*` branch/worktree discipline, diff & change-report generation, automated test execution, and strict **NEVER touch `main` or deploy production** governance!
8. **与 ONE 现有架构的冲突**: Full Docker-per-conversation containers are heavy on personal laptops; ONE uses native macOS **isolated Git worktrees + allowlisted read-only/sandboxed builds** by default, keeping Docker optional.
9. **原生实现难度**: **Medium** (native Swift `AutonomousDevEngine` over `/usr/bin/git` + `SecurityKernel` + `AutonomousTaskEngine`).
10. **实际接入成本及资源需求**: Zero external servers or paid keys; `< 20 MB` RAM overhead using macOS native Git & Swift/Node toolchains.
