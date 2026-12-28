# MonoRun

Zero-config local service manager and debug panel for multi-service workspaces and Code Agent workflows in VS Code.

## Features

- **Zero-config discovery** for **Node.js**, **Java (Maven & Gradle)**, and **.NET** services across multi-project repositories, filtering out libraries and aggregation scripts.
- **Native VS Code Sidebar** displaying live status, listening ports, and PIDs with 1-click browser open.
- **Clean lifecycle & zero-config Debug**: Start, Stop (full process-tree cleanup), Restart, and concurrent multi-service Debug without writing `launch.json`.
- **1-service-1-terminal & Code Agent log copy**: Focus per-service terminals and copy recent logs with one click.
- **Optional overrides**: Configure overrides via VS Code `monorun.*` settings (`Config > Auto-discovery`).

## Development

```bash
pnpm install
pnpm run build
pnpm run check
pnpm run lint
```

### Test in VS Code

Press **F5** in VS Code to launch an Extension Development Host.

To load MonoRun and open a target project directly, run this from the repo root after building:

```bash
code --extensionDevelopmentPath=. ../your-project
```

This opens the project in a new Extension Development Host window with MonoRun loaded. Trust the workspace when prompted. For a breakpoint debugger, use **F5** instead.

During development, run `pnpm run watch` in a separate terminal and reload the Extension Development Host window (`Cmd+R` / `Ctrl+R`) to pick up changes.

## Built with

MonoRun's product specs, notes, and release context are managed with [Harborly](https://harborly.dev) — a product workspace shared between web conversations and local coding agents.
