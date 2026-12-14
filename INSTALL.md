# Install Relay

Relay runs on Apple silicon Macs with macOS 13 or later. Pick one installation method and use it for updates. No Relay account is required.

## Ask your agent

Copy this into a local agent with terminal access.

```text
Install Relay from https://github.com/optimelv/relay on this Mac.
Read INSTALL.md. Check for an existing copy first. Use the local
source installer from the latest stable release. If no release is
available, use the checkout I provided. Verify the app and open it.
Keep my skills, agent settings and macOS security settings unchanged.
```

**For agents.** Check the Mac architecture, OS and both Applications folders. If a copy already exists, report its path and version. Keep its original installation method. Never replace a different app or create a second copy. If the user selected Homebrew, follow that section. Otherwise use NPX. Ask before adding missing prerequisites. If there is no release or trusted checkout, stop. Do not fetch a similarly named package. Check the installed version, then open the exact verified path. Let the user handle any system security dialog. Agent login and MCP registration are separate choices in Relay.

## NPX

The installer builds one release locally. You need arm64 Node.js 24 or newer, npm, Apple’s Command Line Tools, an internet connection and at least 1.5 GB of free space. You do not need an npm login. The installer uses a temporary folder, installs locked dependencies with lifecycle scripts disabled and verifies the app’s local signature before placing it in Applications.

Use the [v0.1.0 installer](https://github.com/optimelv/relay/releases/tag/v0.1.0). For newer versions, use the URL from that release.

```sh
npx https://github.com/optimelv/relay/releases/download/v0.1.0/optimelv-relay-0.1.0.tgz install
```

To verify the package before running it, save the installer and its matching SHA-256 file in the same folder. Run this check there.

```sh
shasum -a 256 -c optimelv-relay-0.1.0.tgz.sha256
```

Stop if the check fails. For a verified local file, use `npx --package="$PWD/optimelv-relay-0.1.0.tgz" relay-installer install`. A checksum verifies the bytes against the digest you obtained. Only install releases from a source you trust.

| Action | Replace the final `install` with |
| --- | --- |
| Check requirements and compare the copy with this installer | `doctor` |
| Upgrade an older managed copy | `update` using the **new** installer |
| Remove the managed app and its receipt | `uninstall` |

Quit Relay before updating or uninstalling. A second install of the same version leaves the app alone. The installer refuses downgrades and won't adopt a manual or Homebrew copy. It normally uses `/Applications/Relay.app`. If you need a per-user installation, create `~/Applications` if necessary, check for other copies and append `--app-dir "$HOME/Applications"`. Use the same path each time. Do not use sudo.

If setup was interrupted, check the reported transaction folder before trying again. A folder named `previous` and its matching `previous.json` contain the old bundle and receipt. Preserve both until you verify the active app. Skills, agent configuration and Relay settings stay outside the app.

<details>
<summary>Build the installer from a checkout</summary>

**From a checkout.** In the Relay project folder, run the following.

```sh
npm run installer:pack
installer="$PWD/release/installers/optimelv-relay-$(node -p "require('./package.json').version").tgz"
npx --package="$installer" relay-installer install
```

</details>

## Homebrew

Choose one of the two options in the [Relay tap](https://github.com/optimelv/homebrew-tap).

### Local build

Homebrew installs the command and Node.js 24. The command builds the app from the same package as NPX. You need Apple’s Command Line Tools.

```sh
brew install optimelv/tap/relay-installer && relay-installer install
```

- **Check** with `relay-installer doctor`.
- **Update** with `brew upgrade optimelv/tap/relay-installer && relay-installer update`.
- **Remove** with `relay-installer uninstall && brew uninstall optimelv/tap/relay-installer`.

Quit Relay before changing the app. Removing the Homebrew command alone leaves the app in place.

### Prebuilt DMG

This option needs no Node.js. Homebrew checks the DMG against its pinned SHA-256 value. The free build is ad hoc signed and has not been notarized by Apple.

```sh
brew install --cask optimelv/tap/relay
```

Open **Relay** from Applications. If Apple cannot verify it, follow the [illustrated first-open steps](./README.md#run-on-your-mac). Stop if macOS reports damage or malware. Never disable Gatekeeper.

For an update, quit Relay and run `brew upgrade --cask optimelv/tap/relay`. For removal, run `brew uninstall --cask optimelv/tap/relay`. Both keep your skills.

## Direct download

Use the [Mac installer and first-open guide](./README.md#run-on-your-mac) if you prefer Finder. After opening Relay you can [connect your agents](./docs/guide.md#agent-setup).
