# Official Langboard catalog release

Tweezer is maintained in this public repository and consumed by Langboard through a server-owned catalog projection.

## Source of truth

- Public source: `yamonco/tweezer-langboard-app`
- Package declaration: `manifest.json`
- Package icon: `panel/assets/tweezer-picker.svg`
- MV3 source: `extension/`
- Package build: `python3 scripts/build_package.py`
- Extension build: `npm run build:extension`

The Langboard server catalog (`OFFICIAL_APPS` in the server's `OfficialAppPackages.py`) pins the repository, one fixed asset name and the release tag; the server downloads the asset from the GitHub release, checks the asset digest and requires the package declaration to carry the same key and version. This repository does not copy Langboard server catalog code and does not depend on Goldenbase.

## Release checks

The package key is `tweezer` (the official name; an earlier instance had it installed as `twizzer`).
Release `0.2.1` declares `panels.render`, `cards.create`, `cards.read`, `cards.presentation` and `resources.read` (the same set as `0.2.0`); it differs from `0.2.0` only in the extension it carries (0.5.1, which keeps picking working right after an update).
The card's evidence files, body images and metadata go through the signed-in person's own session on
app-owned cards too, which the SDK keeps available to users and user-delegated clients, so no attachment
capability is declared. App-owned element feedback cards identify
themselves with `app.<app-key>.element_feedback` — `app.tweezer.element_feedback` for this package — and
the purple `🟣` marker.

## Catalog entry

Release `v0.2.1` is published (https://github.com/yamonco/tweezer-langboard-app/releases/tag/v0.2.1) with the catalog asset `langboard-app-tweezer.zip`. The server's own `download_official_package` and `validate_package` (run from `OfficialAppPackages.py` with this entry added in memory) accept it: the asset is the release's only one by that name, its GitHub digest, address and size match, and the declaration carries key `tweezer` and version `0.2.1`. The line the server catalog needs:

```python
OfficialApp("tweezer", "yamonco/tweezer-langboard-app", "langboard-app-tweezer.zip", "Tweezer", "Page problem reports picked in Chrome, with evidence and position metadata.", "development"),
```

It follows the key of the declaration, not the `-panel` suffix of the signal-inbox apps: `tweezer` is the official name.

## Administrator installation

The catalog entry points to `yamonco/tweezer-langboard-app`, release `v0.2.1`, asset `langboard-app-tweezer.zip`
(the build writes the same bytes as `tweezer-0.2.1.zip`). The Chrome extension ZIP is a separate artifact. Do not upload it as the Langboard catalog package.

1. Approve the declaration and its `panels.render`, `cards.create`, `cards.read`, `cards.presentation` and `resources.read` capabilities.
2. Grant Tweezer to the target board and select one approved `site` resource.
3. Issue a connection credential. Enter it into the open extension panel only; it lasts at most 24 hours.

Customer acceptance requires native OAuth, board and site selection, one selected page element, both reviewed captures, one created `app.tweezer.element_feedback` card and two readable attachment records.

```sh
python3 scripts/validate_package.py
node --test extension/langboard.test.js
npm run build:extension
python3 scripts/build_package.py
python3 scripts/package_extension.py
git diff --check
```

After installation, board consent, site resource selection, and connection credential issuance remain host-controlled steps. Installing the package alone grants no board access.
