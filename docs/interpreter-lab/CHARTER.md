# One Live Interpreter — Engineering Charter

Last verified: 2026-12-25. Repository: https://github.com/jsbs25/DI-.

## Mission
Deliver continuous, revisable speech translation, prioritizing Mandarin ↔ Arabic (MSA and Jordanian/Levantine), then English ↔ Arabic and Mandarin ↔ English.

## Non-negotiable architecture
- Continuous audio ingestion; interim source hypotheses; incremental target text/audio.
- Stable segment identity and stable-prefix commits; late revisions update their original segment.
- Revisions must be visible and graceful; do not wait for full silence as the normal decode trigger.
- Browser SpeechRecognition is optional only. Server streaming must work without it.
- Preserve speaker, direction, timestamps and source/target alignment.

## Safety and cost
Do not change secrets, .env, server_data, uploads, databases, user records, backups, deployment workflows or credentials during interpreter experiments. No paid API, paid GPU or increased production cost without documented review and explicit approval. No destructive git cleanup/reset. Deploy only via the existing protected workflow after all release gates pass. A health check alone does not prove backend revision.

## Evidence policy
Separate deterministic tests, synthetic fixtures, licensed/consented real recordings, and real-device measurements. Never present synthetic results as language quality. Never claim superiority over Apple/Google without reproducible, language-specific device comparisons.
