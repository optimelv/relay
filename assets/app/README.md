# Relay app icon

Original vector artwork in `relay-icon.svg`, based on Relay's existing folder/R mark. Graphite tile, white folder, static lighting. The app wordmark is unchanged.

Run `node scripts/build-app-icon.mjs` on macOS with Chrome installed to reproduce the PNG and ICNS. The ICNS includes 16 through 1024 px representations. Packaging uses it for the app and disk-image volume icon.

Apple icon guidance: https://developer.apple.com/design/human-interface-guidelines/app-icons

This is a static ICNS for the Electron packaging path, not a layered Icon Composer asset.
