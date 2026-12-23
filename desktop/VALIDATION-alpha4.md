# Desktop 2.0.0-alpha.4 validation

2026-12-23: manual GitHub Releases update checker; version ordering including prereleases, fixed repo & artifact naming, digest/size validation, allowlisted HTTPS redirects, fail-closed on missing/incorrect digest; only explicit native confirmation can start an installer. Portable mode reveals verified download for user replacement. No background update, no credentials or chat data sent. Unsigned artifacts remain unsigned; no bypass of OS prompts.

93/93 Node, 9/9 Python, TypeScript and JS syntax checks passed. Six new updater tests use synthetic bytes; real isolated Electron updater button/IPC check with mocked release and native dialog passed both source and packaged ASAR, along with attachment round-trip and persistence. Real anonymous GitHub check returned alpha.1 and both SHA256 digests matched the original local artifacts. Real installation of a future update from the updater is not yet tested. Alpha.3 existing regression limitations remain.
