# One Live Interpreter — Engineering Charter

Last verified: 2027-01-01. Repository: https://github.com/jsbs25/DI-.

## Mission
Deliver continuous, revisable speech translation. Priority: Mandarin ↔ Arabic (MSA and Jordanian/Levantine evaluated separately), then English ↔ Arabic, then Mandarin ↔ English.

## Non-negotiable behavior
- Ingest audio continuously and expose interim source hypotheses while speech is active.
- Produce incremental target text and, where enabled, streamed translated audio.
- Maintain stable segment identity and stable-prefix commits; late revisions update the original segment and speaker.
- Permit bounded revisions without flicker or duplication. Silence/endpointing may finalize a turn but must not be the normal trigger for first translation.
- Browser SpeechRecognition is optional; server-side streaming must work when it is unavailable or disabled.
- Preserve speaker, direction, timestamps and source/target alignment.

## Evidence policy
Separate deterministic event tests, synthetic protocol/timing fixtures, consented/licensed real audio, and real-device measurements. Synthetic results are not language-quality results. Report p50/p95 by language direction, Arabic variety, browser/device and network. Do not claim superiority over Apple or Google without reproducible language-specific comparisons.

## Production and cost safety
Do not change secrets, .env, server_data, uploads, databases, user records, backups, deployment workflows or panel credentials as part of interpreter experiments. Do not enable paid APIs, provision paid GPUs, or increase production costs without a documented review and explicit approval. Never use destructive git reset/clean. Deploy only through the existing protected workflow after every release gate passes. A successful workflow step or health check alone does not prove the deployed interpreter revision; verify the backend revision independently.
