# Jenkins Auto Deploy

A local web portal (plus a PowerShell CLI) to build branches and deploy snapshots through Jenkins, run release rollouts, lock/unlock branches and check deployed versions.

## Quick start (Windows)

Prerequisites: Node.js LTS and PowerShell.

```bat
portal\start-portal.bat          :: start the portal at http://localhost:5173
portal\start-portal.bat -Build   :: rebuild the React UI after changing portal/web/src
portal\start-portal.bat -Check   :: list Jenkins projects and deploy choices, then exit
```

You are asked for your Jenkins user ID / API token on first start (or set `JENKINS_USER` / `JENKINS_TOKEN`). The UI is built automatically if `portal/dist` is missing. Never commit tokens.

## Layout

| Path | Purpose |
|---|---|
| `portal/server.js` | Node backend (Jenkins, Skooner, run persistence) |
| `portal/web/` | React + Vite UI source (`npm run build` -> `portal/dist`) |
| `portal/dev/` | Mock Jenkins / Skooner servers for local development |
| `portal/*.json` | Config: `portal.config.json`, `health-endpoints.json`, `skooner.json` |
| `jenkins-deploy.ps1`, `jenkins-deploy.config.json` | Standalone CLI deploy script |
| `docs/` | User guide, architecture, product and design docs |
| `CLAUDE.md` | Guidance for Claude Code |

Generated/ignored: `node_modules/`, `portal/dist/`, `portal/runs.json`, `portal/rollouts.json`.

## Docs

- [User guide](docs/USER_GUIDE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Product](docs/PRODUCT.md) · [Design](docs/DESIGN.md)
