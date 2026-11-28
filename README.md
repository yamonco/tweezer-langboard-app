# Tweezer Langboard app

Tweezer is a standalone Langboard external app. It has no FractalOps runtime dependency.

## Ownership and catalog boundary

This repository is the canonical public source for Tweezer. Goldenbase and FractalOps are not build, runtime, or release dependencies. The Langboard server owns the official catalog projection in its own repository. A catalog change references a tagged Tweezer release asset and its SHA-256 digest, then is reviewed and merged by Langboard maintainers. Tweezer source changes stay in this repository.

Release flow:

1. Build and validate the package and MV3 extension in this repository.
2. Create a signed/tagged release asset from the package build.
3. Submit the Langboard catalog projection with the exact repository, tag, asset name, and digest.
4. Install the approved package on a board, grant board capabilities, select a site resource, and issue a connection credential separately.

## Chrome extension

Build with Node.js 22 or later.

```sh
npm ci
npm run build:extension
node --test extension/langboard.test.js
```

Load `dist/extension` as an unpacked extension, then click Tweezer in the toolbar on the page you want to review. Enter your Langboard API HTTPS origin and sign in using its native OAuth provider. Tweezer lists the boards visible to your account. Pick a board and supply its approved site resource ID and a Tweezer app-connection credential for that board. The credential fields and access token stay in the open side panel’s memory.

Select an element, review both screenshots and submit. The app-connection credential creates the app-owned card. The signed-in user must have native permission to edit the card and add attachments. Tweezer uploads through the Langboard native attachment action and reads back both attachment records. Keep the panel open until completion to retain the request identity and captures for reconciliation.

The extension requires the Langboard OAuth server at `/mcp/oauth`, dynamic public-client registration, PKCE and `mcp:access`. Allow the exact installed extension origin and its Chrome identity redirect URL. The QA host operator configures the upstream identity provider callback separately.

See the [Chrome deployment guide](docs/chrome-deployment.md) for release packaging, OAuth configuration, and Chrome Web Store publication.

The browser SDK boundary is documented in [Langboard SDK contract](docs/sdk-contract.md). Tweezer has no dedicated server. Human native OAuth and app connection credentials remain separate, while board discovery, app-card creation, resource reads, and attachment readback use the shared Langboard contracts.

After native OAuth, Tweezer loads both the user's starred boards and all boards visible to that account. The selected board controls where the card is created. The optional site-memory switch stores only a hostname-to-board UID mapping in Chrome local storage. It stores no access token, app credential, page content or screenshot. A remembered mapping is only a suggestion and is revalidated against the current board list after every sign-in.

## Catalog package

`manifest.json` is a portable Langboard app package. `panel/assets/tweezer-picker.svg` is the violet tweezer picker icon. The package contains no credentials, tenant identifiers, private URLs, or customer data.

Install through the Langboard administrator package catalog or manual package upload. Approve the declaration first, then grant the Tweezer app on the target board, select the approved `site` resource, and issue a connection credential. These are separate host-controlled actions.
