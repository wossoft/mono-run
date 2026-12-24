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

Press **F5** in VS Code to launch an Extension Development Host.

## Built with

MonoRun's product specs, notes, and release context are managed with [Harborly](https://harborly.dev) — a product workspace shared between web conversations and local coding agents.
