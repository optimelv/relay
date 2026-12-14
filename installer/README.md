# Relay for Mac

Build Relay on an Apple silicon Mac with macOS 13 or later, Node.js 24+ (arm64), npm and the Apple Command Line Tools.

This package contains the Relay source for one release. Running the installer installs locked build dependencies in a temporary directory, builds the app locally and verifies its ad hoc signature. It never disables macOS security checks or enrolls your agents. Installation requires an internet connection.

Use the same package specifier with `install`, `doctor`, `update` or `uninstall`. For updates, use the new release's installer. The default destination is `/Applications/Relay.app`. To choose another existing folder, pass `--app-dir "/absolute/path"`. Keep using the same folder. Quit Relay before updating or removing it.

Only copies managed by this installer can be updated or removed. If you already use Homebrew or a manual DMG installation, stay with that method. Uninstall keeps your skills, agent settings and app data.

[Project and installation guide](https://github.com/optimelv/relay/blob/main/INSTALL.md)
