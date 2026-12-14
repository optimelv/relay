# Building Relay for macOS

## Local app

Use an Apple silicon Mac, an arm64 build of Node.js 24 or later, Git and Apple's Command Line Tools. Work in a local directory outside cloud sync.

```sh
npm ci
npm run package:app
open release/Relay-darwin-arm64
```

Drag **Relay.app** to Applications and open that copy before enabling agent tools. The launcher path belongs to the copy you open. The app blocks registration on the installer volume and in macOS App Translocation. A pre-existing third-party MCP entry stays untouched.

## Local installer

`npm run package` also builds a DMG, a ZIP and SHA-256 files under `release/`. Finder saves the layout on a temporary volume named for the release, for example `Relay 0.1.0`. Eject older copies of the same version before checking its background. Use a logged-in desktop session and allow the build host to control Finder if macOS asks. The app-only command works without Finder.

```sh
npm run verify
npm run package
(cd release && shasum -a 256 -c Relay-*.sha256)
```

The packager checks the sealed bundle, runtime scripts and notices. It extracts the ZIP and mounts the final DMG read-only to check the app, artwork, layout metadata, and Applications link. Only complete builds replace the previous outputs. Neither command replaces an installed application or submits a build to Apple. Local builds use an ad-hoc signature.

## GitHub DMG without notarization

For a release with a manual first open, use the DMG and matching `.dmg.sha256` from the same successful local build. Include the source and link to the [illustrated installation steps](../README.md#run-on-your-mac). State prominently that Apple hasn’t notarized the build. A checksum identifies the file and cannot authenticate its publisher.

Before publishing, check the exact files with a normal browser download on a separate Apple silicon Mac. Leave Gatekeeper enabled. Verify the checksum, quit Relay, copy it in Finder and eject the DMG. Check for older copies in `~/Applications` or local build folders. Open `/Applications/Relay.app` directly and confirm which copy is running with **Show in Finder** before recording the result. For the unverified-app notice only, confirm that **Open Anyway** names Relay. Stop on any damage, malware, or checksum warning. Check that the app launches again normally. Record any managed-device restrictions and keep [the source build](../docs/guide.md#build-from-source) available.

The install window uses real Finder icons and filenames. Its background and first-run dialog share the illustration in `assets/app/installer-folders.svg`. After editing the artwork, run `node scripts/build-installer-art.mjs` on macOS with Chrome installed. This rebuilds both resolutions and checks contrast behind the filenames. Run `npm run test:package`, then open a fresh DMG in Finder to inspect the alignment and the Applications shortcut.

## NPX and Homebrew

`npm run installer:pack` builds a source-only installer in `release/installers/`. The root package remains private. The tarball has one executable, no runtime dependencies and no install hooks. No npm login is necessary for NPX to run a release URL. The optional npm name is only a package identifier until published by its owner.

For a **free ad hoc DMG**, prepare both channels from the same clean, tested Apple silicon checkout. The Cask states that the DMG is not notarized. Do not use that notice for Developer ID distribution.

```sh
npm run verify
npm run package
version=$(node -p "require('./package.json').version")
npm run installer:pack -- --dmg "release/Relay-$version-macos-arm64.dmg"
(cd release/installers && shasum -a 256 -c "optimelv-relay-$version.tgz.sha256")
```

The last packaging command checks the DMG filename and checksum. It generates two recipes in `release/installers/homebrew-tap/`. The `relay-installer` formula uses the exact NPX tarball. The `relay` cask uses the matching prebuilt DMG. The source-only command does not refresh any prior cask. Use a fresh release directory and never reuse a released version number.

1. List the generated tarball with `tar -tzf` and review both recipes. Test a fresh install and an upgrade from the previous release on an isolated Mac. Confirm the app path, version and bundled tools. Do not use a personal profile.
2. When publication is authorized, attach the DMG, installer tarball and both checksums to the matching GitHub release tagged `v<version>`. Keep the exact filenames. Verify the public downloads and hashes before advertising them. No registry publish step is required.
3. Publish the contents of the generated tap directory as `optimelv/homebrew-tap`. On subsequent releases update its Relay files without replacing unrelated formulas. Test the local build and cask paths separately in clean Homebrew environments.
4. Check the [install instructions](../INSTALL.md) against the release. Test the NPX URL without GitHub credentials and the quarantined DMG on a separate Mac. Publishing and notarization are never part of `installer:pack`.

## Checks for maintainers

- `npm run test:setup:mac` starts the packaged app with disposable profiles. It needs both agent CLIs on PATH and an active desktop. It verifies MCP registration, conflict protection and restart. To check the handoff after opening the DMG first, append the installed copy and the mounted copy in that order, e.g. `-- "/path/to/Relay.app" "/Volumes/Relay 0.1.0/Relay.app"`.
- `npm run test:updates:mac` needs internet access and both CLIs. It seeds a historical public GitHub revision tracking main in temporary homes. A fresh service checks live upstream, updates, undoes, reapplies and verifies that local edits block replacement. It performs no model calls.
- `npm run test:native` and `npm run test:mcp` exercise live public sources and temporary agent profiles. Tests that require access to personal accounts are outside the default verification suite.
- The [macOS workflow](../.github/workflows/verify.yml) runs the locked install, dependency audit, build, tests and app-only packaging. It publishes nothing.

## Developer ID distribution

Keep public binary builds separate from local builds. This step requires a valid Developer ID Application identity and an existing Keychain profile for Apple's notary service. See [Apple's distribution guide](https://developer.apple.com/developer-id/) and [Electron code signing](https://www.electronjs.org/docs/latest/tutorial/code-signing).

Set `RELAY_SIGN_IDENTITY` to the exact certificate name and `RELAY_NOTARY_PROFILE` to the profile name. Keep credentials in Keychain. With explicit release approval, `npm run package:distribution` signs the app with hardened runtime, **uploads an app archive and the final signed DMG to Apple for notarization**, staples the tickets and runs local policy checks. Missing credentials stop the build. Successful artifacts go to `release/distribution/`. No GitHub release is created.

Before publishing a notarized build, download a candidate on a separate clean Apple silicon Mac. Check the first open through Finder with Gatekeeper enabled, the DMG layout, installation into Applications, first launch, optional agent registration, a reversible skill change, restart and removal. Recheck both checksums. A local signature check alone cannot establish that first-run behavior.
