# Chengdu-mono

Management repository for the Chengdu projects. It holds no application code of its own. It lists the child repositories in `.hagicode/monospecs.yaml`, clones them into `repos/` (git-ignored), and keeps the shared monorepo tooling (clone script, OpenSpec change records).

## Child repositories

| Path | Role |
| --- | --- |
| `repos/chengdu` | Chengdu restaurant website, a statically generated Astro site. |
| `repos/chengdu-menu-assets` | Private working repo for the restaurant menu: dish photos, print templates and renders. |
| `repos/chengdu-operations` | Private operations repo for production, business and operations (TikTok, Facebook, etc.). |

## Getting started

```sh
npm install            # the root also ships a pnpm-lock.yaml
npm run clone:repos   # clone the repositories listed in .hagicode/monospecs.yaml into repos/
```

Each child repo has its own setup. For the website, see `repos/chengdu/README.md`.

## Tests

```sh
npm run test:clone-repos   # tests for scripts/clone-repos.mjs
```

See [AGENTS.md](AGENTS.md) for the layout and workflow rules.

## License

MIT, as declared in `package.json`. The repository has no separate LICENSE file.
