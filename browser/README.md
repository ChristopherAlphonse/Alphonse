# Browser

One browser tool for Claude Code, Kiro and OpenCode. It drives your own signed-in Chrome through an extension, never a second browser or profile.

## Set up

```sh
bun browser/scripts/browse.ts launch
```

If the extension is missing, this opens `chrome://extensions` and copies the folder path. Turn on Developer mode, choose Load unpacked, paste the path. You do this once.

Then pair the extension with this computer, also once:

```sh
bun browser/scripts/browse.ts pair
```

It prints a code. Right-click the extension's icon, choose Options, enter the code and click Connect.

## Use

Agents see only tabs in the blue "Agent" group. Click the extension icon on a tab to grant or take back access.

```sh
bun browser/scripts/browse.ts open https://example.com   # prints a tab id
bun browser/scripts/browse.ts snapshot <tab>
```

Every command is in [SKILL.md](SKILL.md).
