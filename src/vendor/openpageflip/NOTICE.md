# OpenPageFlip source attribution

This directory vendors the framework-agnostic core from [benhonda/openpageflip](https://github.com/benhonda/openpageflip), version 0.7.0 (MIT License).

- Upstream package: `@openpageflip/core`
- Upstream release: 0.7.0
- License: MIT; see `LICENSE`.
- Source is vendored so ONE can keep an isolated adapter and avoid a runtime/CDN dependency.
- The vendored core is not yet the production default. ONE's adapter is subject to compatibility and regression tests before activation.
- Upstream API and geometry are tracked in this snapshot; updates must be deliberate and reviewed.

No upstream React wrapper is vendored: ONE owns the thin lifecycle adapter to preserve the reader state and app page model.
