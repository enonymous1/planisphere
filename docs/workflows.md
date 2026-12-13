# GitHub Actions workflows

Two workflows. Every action used, its vendor, where to find it, and its
typical usage:

## CI (`.github/workflows/ci.yml`)

Runs on push to `main` and on pull requests, on Ubuntu and Windows:
install, typecheck, unit tests, production build, bundle-budget guard.

## Pages (`.github/workflows/pages.yml`)

Runs on push to `main` (and manually via `workflow_dispatch`).
**Validate → build → deploy are separate jobs on purpose**: uploading
the Pages artifact and deploying it from the same job can hit GitHub's
"Found 0 artifact(s)" visibility transient. The job handoff avoids it,
and re-running a failed deploy job never uploads a second artifact
(re-running a job that uploads creates a duplicate `github-pages`
artifact, which `deploy-pages` then refuses to choose between).

## Actions used

| Action | Vendor | Link | Typical usage |
| --- | --- | --- | --- |
| `actions/checkout@v7` | GitHub | <https://github.com/actions/checkout> | Check out the repository onto the runner. Used with `persist-credentials: false` since nothing here pushes. |
| `actions/setup-node@v7` | GitHub | <https://github.com/actions/setup-node> | Install Node.js (22 here) and cache npm dependencies keyed on `package-lock.json`. |
| `actions/configure-pages@v6` | GitHub | <https://github.com/actions/configure-pages> | Detect the Pages site configuration before uploading the artifact. |
| `actions/upload-pages-artifact@v5` | GitHub | <https://github.com/actions/upload-pages-artifact> | Package `dist/` as the `github-pages` artifact for the deploy job. Must move in lockstep with `deploy-pages`. |
| `actions/deploy-pages@v5` | GitHub | <https://github.com/actions/deploy-pages> | Deploy the uploaded artifact to GitHub Pages; needs `pages: write` + `id-token: write` and the `github-pages` environment. |

Dependabot (`.github/dependabot.yml`) groups npm and GitHub Actions
updates into one monthly PR per ecosystem, so coupled bumps — notably
the Pages upload/deploy pair — are reviewed together.
