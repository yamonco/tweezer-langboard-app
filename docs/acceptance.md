# Acceptance gates

This repository is the public Tweezer package boundary. It is intentionally independent from FractalOps.

## Complete in this repository

- Langboard package declaration schema 2 with `panels.render`, `cards.create`, `cards.read`, and `resources.read`.
- Shared `cards.presentation` capability with `card.presentation.v1` and the `app.tweezer.element_feedback` identity marker.
- Explicit `card_lifecycle` policy for element feedback cards.
- Deterministic package build and public-data scan.
- Purple cursor store icon.
- Public GitHub release asset.

## Host gates

- Langboard administrator installs and approves the release package.
- A board administrator grants the declared capabilities and selects a `site` resource.
- The MV3 extension completes native OAuth PKCE and board discovery through the selected Langboard host.
- The extension's selected-element workflow calls the approved native card command.
- Current-screen and full-page evidence use the signed-in user’s native attachment action with current card update permission. Verify both files open from the app-owned card.
- Acceptance in the designated Windows QA Chrome profile must prove one created card, duplicate-safe retry, expired-session recovery, and both evidence receipts using the deployed host and its actual permissions.
