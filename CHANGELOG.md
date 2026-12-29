# Changelog

## 0.1.2

- Expose all `package.json` scripts directly under Node.js items, and discover script-only Node.js projects (without service-level Run/Debug actions) alongside runnable services.
- Add common Maven lifecycle commands (`clean`, `validate`, `compile`, `test`, `package`, `verify`, `install`) under Java Maven services.
- Add common .NET commands (`clean`, `restore`, `build`, `test`, `publish`) under .NET services.
- Execute scripts and project commands via the inline Play button in an ephemeral terminal that closes automatically when pressing Enter after completion.
- Allow pressing Enter in any finished (`stopped` / `crashed`) service terminal to close it immediately while preserving recent logs.
- Default the Services panel to grouped Tree View (by language) instead of Flat List view.

## 0.1.1

- Add **Open in Terminal** action to open a shell directly in a service's project directory (inline button and context menu).
- Add **Stop** and **Restart** actions to the VS Code Terminal panel title bar when an active MonoRun service terminal is focused.
- Document local CLI launch workflow (`code --extensionDevelopmentPath`) in README.

## 0.1.0

- Initial release of MonoRun VS Code extension with multi-language service discovery, lifecycle management, debugging, dedicated terminals, and Services panel.
