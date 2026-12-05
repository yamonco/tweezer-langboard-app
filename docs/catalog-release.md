# Official Langboard catalog release

Tweezer is maintained in this public repository and consumed by Langboard through a server-owned catalog projection.

## Source of truth

- Public source: `yamonco/tweezer-langboard-app`
- Package declaration: `manifest.json`
- Package icon: `panel/assets/tweezer-picker.svg`
- MV3 source: `extension/`
- Package build: `python3 scripts/build_package.py`
- Extension build: `npm run build:extension`

The Langboard server catalog must pin the exact Tweezer tag, release asset name, repository, and SHA-256 digest. The server repository owns that projection. This repository does not copy Langboard server catalog code and does not depend on Goldenbase.

## Release checks

Release `0.1.2` uses the shared Langboard `card.presentation.v1` contract.
App-owned element feedback cards identify themselves with
`app.tweezer.element_feedback` and the purple `🟣` marker.

## Administrator installation

The deployed official catalog entry points to `yamonco/tweezer-langboard-app`, release `v0.1.2`, asset `tweezer-0.1.2.zip`. The Chrome extension ZIP is a separate artifact. Do not upload it as the Langboard catalog package. Changes after the `v0.1.2` tag require a new tagged package and a new Langboard catalog review.

1. Approve the declaration and its `panels.render`, `cards.create`, `cards.read` and `resources.read` capabilities.
2. Grant Tweezer to the target board and select one approved `site` resource.
3. Issue a board-scoped connection credential. Enter it into the open extension panel only.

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
