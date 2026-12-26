# [Relay website](https://optimelv.github.io/relay/)

An English landing page for the Mac app. The library, quick search, destination picker and update preview use examples in the browser. They never connect to the desktop service or modify local skills.

## Local development

Use Node.js 24 and the dependencies from the repository root. Run `npm ci` there once on a fresh checkout. Run these commands from the same directory.

```sh
npm --prefix website run dev
npm --prefix website run build
npm --prefix website test
npm --prefix website run preview
```

The test starts an isolated preview of the production build in Chrome. It checks five window sizes, folder motion and layer order, keyboard navigation, the film, sample workflows and both installation panels. It captures copy requests in memory and never runs installation commands.

To check another installed browser, run `RELAY_BROWSER=msedge npm --prefix website test`, or use `firefox` or `webkit` with the corresponding Playwright browser installed. For a custom WebKit launcher, set `RELAY_WEBKIT` to its path.

## GitHub Pages

The [Pages workflow](../.github/workflows/pages.yml) builds changes on `main`, runs the browser tests and checks both versioned downloads before publishing `website/dist/`. If the app version changes before its release is public, rerun **Publish Relay website** from Actions once the DMG and NPX archive are available.

Run `npm --prefix website run test:live` to check the public site. The same browser options work with the live tests.

## Static hosting

Serve the contents of `website/dist/` over HTTPS. Asset paths are relative, so a subdirectory works. The build prerenders the React page, bundles the original film from `docs/media/relay-one-place.mp4` and includes license notices. The film only loads when someone presses **Watch film**.

When preparing a release, check the root package version against the published assets. Keep `src/product.ts` in sync with [the install guide](../INSTALL.md). The Mac app, versioned download and NPX package live on GitHub Releases.
