import { version } from '../../package.json';

export const repo = 'https://github.com/optimelv/relay';
export const guide = repo + '/blob/main/docs/guide.md';
export const release = repo + '/releases/tag/v' + version;
export const assets = repo + '/releases/download/v' + version;
export const dmg = assets + '/Relay-' + version + '-macos-arm64.dmg';
export const writingRepo = 'https://github.com/optimelv/contextual-writing-skill';
export { version };

export const installers = {
  Homebrew: {
    command: 'brew install optimelv/tap/relay-installer && relay-installer install',
    text: 'Build on your Mac with Homebrew and Apple’s Command Line Tools. Homebrew installs Node.js 24 for you.',
  },
  NPX: {
    command: 'npx ' + assets + '/optimelv-relay-' + version + '.tgz install',
    text: 'Build from the GitHub release with arm64 Node.js 24 or later, npm, and Apple’s Command Line Tools.',
  },
  DMG: {
    text: 'The prebuilt app is not notarized by Apple. macOS may block the first launch. Verify the download before opening it.',
    command: '',
  },
} as const;
export type Method = keyof typeof installers;
