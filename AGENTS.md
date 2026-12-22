# AGENTS.md

Guide for agents working in the Chengdu-mono root.

## Layout

- `.hagicode/monospecs.yaml`: the managed child repository list (path, URL, display name, icon, `metadata.workflow`). Committed.
- `.hagicode/monospecs.local.yaml`: git-ignored local URL overrides read by the clone script. Do not commit it.
- `.hagicode/icons/`: repository icons referenced from the yaml.
- `.hagicode/project.yaml`: project settings for hagi. Declares the `hagicode-extend` Skill Kit with `workflow: local-hub-source`. Committed.
- `.hagicode/plans/` and `.hagicode/cadence/`: scheduled-run definitions (plans, and the cadence triggers and hagitasks). Committed.
- `.hagicode/prompts/`: prompts for scheduled runs. `social-metrics-collect.md` writes only `repos/chengdu-operations/metrics/daily.csv`.
- `.gitea/workflows/sync-main.yml`: Gitea Actions workflow that pushes this repo's `main` to GitHub.
- `repos/`: child repositories, cloned on demand and git-ignored by the root. Do not commit them through the root.
- `scripts/clone-repos.mjs` and `scripts/clone-repos.test.mjs`: clone script and its tests.
- `openspec/`: OpenSpec configuration (`schema: spec-driven`) and `changes/` (with `archive/`). No specs are kept: every change sets `skip_specs: true` and `specs/` stays empty.

## Child repositories

Listed in `.hagicode/monospecs.yaml`:

- `repos/chengdu`: Chengdu restaurant website, Astro static site. Workflow label `local-hub-source`.
- `repos/chengdu-menu-assets`: private menu assets (dish photos, print templates, renders). Workflow label `local-hub-source`. Keep private.
- `repos/chengdu-operations`: private operations repo (production, business and operations, TikTok, Facebook, etc.). Workflow label `local-hub-source`. Keep private.

The `metadata.workflow` label is recorded in the yaml. This repo does not define what the label means, so check the child repo's own docs before changing a workflow.

`repos/awesome-site` exists as an empty directory. It is not in the yaml and is not a git repository, so ignore it.

## Commands

Root (`package.json`, uses Node.js):

- `npm run clone:repos`: clone the repositories from the yaml into `repos/`.
- `npm run test:clone-repos`: run `node --test scripts/clone-repos.test.mjs`.

Chengdu website (`repos/chengdu`, Node.js 22 per its README):

- `npm ci`, `npm run dev`: install and start the dev server.
- `npm run typecheck`, `npm test` (jest), `npm run build`: run before submitting changes.
- `npm run serve`: preview the built site. `npm run clean`: remove `dist` and `.astro`.

Before UI work in `repos/chengdu`, read its `AGENTS.md`, `PRODUCT.md` and `DESIGN.md`.

## Workflow rules

- Change the child repository list only through `.hagicode/monospecs.yaml`. Keep `monospecs.local.yaml` out of commits.
- Edit files inside a child repo in that repo, and follow that repo's own workflow and rules.
- Do not commit or push `repos/` contents from the root. The root ignores them.
- Keep `chengdu-menu-assets` private. Its README says the photos are the restaurant's source imagery.
- Keep `chengdu-operations` private as well.
- `.gitea/workflows/sync-main.yml` is fast-forward only (no `--force` or `--mirror`) and needs the `GH_SYNC_TOKEN` secret. Keep it that way.
