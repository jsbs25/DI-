# One Live Interpreter — Engineering Charter

## Mission
Deliver genuine simultaneous, bidirectional speech translation. Priority order:
1. Chinese ↔ Arabic, covering Modern Standard Arabic (MSA) and common Levantine/Jordanian speech.
2. English ↔ Arabic.
3. Chinese ↔ English.

The user experience is a conversation, not a meeting transcript: speaker-aligned bilingual turns, one evolving live item per utterance/semantic turn, revisions in place, and readable finalized history.

## Non-negotiable engineering principles
- Continuous audio ingestion and interim ASR/translation; silence is not the normal prerequisite for translation.
- Preserve stable-prefix text while allowing bounded revisions to provisional suffixes.
- Keep segment identity, speaker, direction, and timestamps stable when late ASR/translation events arrive.
- Browser-native SpeechRecognition is never required. The server streaming path must function without it.
- Test iOS Safari/PWA, Android Chrome/PWA, and desktop browsers separately; do not infer device support from desktop tests.
- No new paid API, paid GPU, or production cost increase without a documented cost review and explicit approval.
- Never alter or upload secrets, .env, server_data, uploads, databases, user records, backups, deployment workflows, or panel credentials as part of interpreter experiments.
- Never use destructive git cleanup/reset commands. Never bypass required CI or release gates.
- A successful website health check does not prove which interpreter backend revision is active. Report backend revision as unverified unless explicitly exposed and checked.
- Do not claim superiority over commercial platforms without reproducible language-specific real-device evidence.

## Experiment protocol
Every change must state one falsifiable hypothesis, baseline commit, exact files, deterministic regression, measurements, limitations, and rollback scope. Work on a separate branch. Run relevant tests, TypeScript, production build, and language/device acceptance where available. Publish a focused PR. Merge/deploy only after required checks and safety gates pass.

## Evidence labels
- **Measured:** collected from a reproducible run with command, fixture, environment, and artifact.
- **Fixture-only:** deterministic synthetic/test data; not speech-quality or real-device evidence.
- **Unverified:** not observed directly.
- **Blocked:** missing fixture, device, permission, credential, or CI evidence.

This charter is restored from verified repository state and current official references on 2026-12-21; it does not claim that historical lab documents were recovered.
