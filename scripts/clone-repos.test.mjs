import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  cloneRepo,
  directoryExists,
  findUnmatchedOverrideWarnings,
  isGitRepository,
  loadLocalOverrides,
  resolveEffectiveUrl
} from './clone-repos.mjs';

const LOCAL_FILE = path.join('.hagicode', 'monospecs.local.yaml');

const PREFIX_REWRITE = `urlPrefixRewrite:
  from: "https://github.com/"
  to: "http://192.168.50.148:30500/"
`;

function createMonoRootWithLocalFile(content) {
  const monoRoot = createTempDirectory('clone-repos-local-');
  mkdirSync(path.join(monoRoot, '.hagicode'), { recursive: true });
  if (content !== undefined) {
    writeFileSync(path.join(monoRoot, LOCAL_FILE), content, 'utf8');
  }
  return monoRoot;
}

function createTempDirectory(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('directoryExists returns true only for folders', async () => {
  const tempRoot = createTempDirectory('clone-repos-');
  const existingDirectory = path.join(tempRoot, 'repos');
  const existingFile = path.join(tempRoot, 'repo.txt');

  mkdirSync(existingDirectory, { recursive: true });
  writeFileSync(existingFile, 'repo', 'utf8');

  assert.equal(await directoryExists(existingDirectory), true);
  assert.equal(await directoryExists(existingFile), false);
  assert.equal(await directoryExists(path.join(tempRoot, 'missing')), false);
});

test('isGitRepository returns false when git metadata probe fails', async () => {
  const tempRoot = createTempDirectory('clone-repos-');
  const repoRoot = path.join(tempRoot, 'repos', 'demo');
  mkdirSync(repoRoot, { recursive: true });

  assert.equal(
    await isGitRepository(repoRoot, {
      execCommandFn: async () => {
        throw new Error('not a git repository');
      }
    }),
    false
  );
});

test('cloneRepo skips clone when the target folder already exists as a git repository', async () => {
  const monoRoot = createTempDirectory('clone-repos-');
  const repoPath = path.join('repos', 'demo');
  const fullRepoPath = path.join(monoRoot, repoPath);
  mkdirSync(fullRepoPath, { recursive: true });

  const executedCommands = [];
  const originalConsoleLog = console.log;
  console.log = () => {};

  let result;

  try {
    result = await cloneRepo(
      {
        displayName: 'Demo Repository',
        url: 'https://github.com/example/demo.git',
        path: repoPath,
        type: 'frontend'
      },
      monoRoot,
      {
        execCommandFn: async (command, options = {}) => {
          executedCommands.push({ command, cwd: options.cwd });

          if (command === 'git rev-parse --git-dir' && options.cwd === fullRepoPath) {
            return { stdout: '.git', stderr: '' };
          }

          throw new Error(`Unexpected command: ${command}`);
        },
        verifyAgentsMdFn: async () => true,
        checkUrlAccessibleFn: async () => {
          throw new Error('Optional URL accessibility check should not run for existing repositories.');
        }
      }
    );
  } finally {
    console.log = originalConsoleLog;
  }

  assert.deepEqual(result, { skipped: true, existing: true });
  assert.deepEqual(executedCommands, [
    {
      command: 'git rev-parse --git-dir',
      cwd: fullRepoPath
    }
  ]);
});

test('loadLocalOverrides treats an absent file as no overrides and no warnings', async () => {
  const monoRoot = createMonoRootWithLocalFile();

  const overrides = await loadLocalOverrides(monoRoot);

  assert.equal(overrides.prefixRewrite, null);
  assert.equal(overrides.byPath.size, 0);
  assert.deepEqual(overrides.warnings, []);
});

test('loadLocalOverrides reads a valid file with prefix rewrite and per-path entries', async () => {
  const monoRoot = createMonoRootWithLocalFile(
    `version: "1.0"\n${PREFIX_REWRITE}repositories:\n  - path: "repos/hagicode-core"\n    url: "http://192.168.50.148:30500/newbe36524/pcode.git"\n`
  );

  const overrides = await loadLocalOverrides(monoRoot);

  assert.deepEqual(overrides.prefixRewrite, {
    from: 'https://github.com/',
    to: 'http://192.168.50.148:30500/'
  });
  assert.equal(overrides.byPath.get('repos/hagicode-core'), 'http://192.168.50.148:30500/newbe36524/pcode.git');
  assert.deepEqual(overrides.warnings, []);
});

test('loadLocalOverrides falls back to no overrides with a warning for malformed YAML', async () => {
  const monoRoot = createMonoRootWithLocalFile('repositories: [\n  - path: "repos/web"\n');

  const overrides = await loadLocalOverrides(monoRoot);

  assert.equal(overrides.prefixRewrite, null);
  assert.equal(overrides.byPath.size, 0);
  assert.equal(overrides.warnings.length, 1);
  assert.match(overrides.warnings[0], /Invalid YAML/);
});

test('loadLocalOverrides falls back with a warning when the file cannot be read', async () => {
  const monoRoot = createTempDirectory('clone-repos-local-');

  const overrides = await loadLocalOverrides(monoRoot, {
    fsModule: {
      readFile: async () => {
        const error = new Error('permission denied');
        error.code = 'EACCES';
        throw error;
      }
    }
  });

  assert.equal(overrides.byPath.size, 0);
  assert.equal(overrides.prefixRewrite, null);
  assert.equal(overrides.warnings.length, 1);
  assert.match(overrides.warnings[0], /Cannot read/);
});

test('loadLocalOverrides warns on a non-mapping top level and ignores the file', async () => {
  const monoRoot = createMonoRootWithLocalFile('- just\n- a list\n');

  const overrides = await loadLocalOverrides(monoRoot);

  assert.equal(overrides.byPath.size, 0);
  assert.equal(overrides.prefixRewrite, null);
  assert.equal(overrides.warnings.length, 1);
});

test('loadLocalOverrides skips entries with an empty path or url and keeps valid ones', async () => {
  const monoRoot = createMonoRootWithLocalFile(
    [
      'repositories:',
      '  - path: "repos/web"',
      '    url: ""',
      '  - path: ""',
      '    url: "http://192.168.50.148:30500/HagiCode-org/docs.git"',
      '  - url: "http://192.168.50.148:30500/HagiCode-org/cli.git"',
      '  - path: "repos/cli"',
      '    url: "http://192.168.50.148:30500/HagiCode-org/cli.git"',
      ''
    ].join('\n')
  );

  const overrides = await loadLocalOverrides(monoRoot);

  assert.deepEqual([...overrides.byPath.entries()], [
    ['repos/cli', 'http://192.168.50.148:30500/HagiCode-org/cli.git']
  ]);
  assert.equal(overrides.warnings.length, 3);
  assert.ok(overrides.warnings.every((warning) => /needs a non-empty path and url/.test(warning)));
});

test('loadLocalOverrides treats an empty file as no overrides without warnings', async () => {
  const monoRoot = createMonoRootWithLocalFile('');

  const overrides = await loadLocalOverrides(monoRoot);

  assert.equal(overrides.byPath.size, 0);
  assert.equal(overrides.prefixRewrite, null);
  assert.deepEqual(overrides.warnings, []);
});

test('resolveEffectiveUrl prefers a per-path override over the prefix rewrite', () => {
  const overrides = {
    prefixRewrite: { from: 'https://github.com/', to: 'http://192.168.50.148:30500/' },
    byPath: new Map([['repos/web', 'http://mirror.local/web.git']]),
    warnings: []
  };

  assert.deepEqual(
    resolveEffectiveUrl({ path: 'repos/web', url: 'https://github.com/HagiCode-org/web.git' }, overrides),
    { url: 'http://mirror.local/web.git', source: 'local-path' }
  );
});

test('resolveEffectiveUrl applies the prefix rewrite when the committed URL matches', () => {
  const overrides = {
    prefixRewrite: { from: 'https://github.com/', to: 'http://192.168.50.148:30500/' },
    byPath: new Map(),
    warnings: []
  };

  assert.deepEqual(
    resolveEffectiveUrl({ path: 'repos/docs', url: 'https://github.com/HagiCode-org/docs.git' }, overrides),
    { url: 'http://192.168.50.148:30500/HagiCode-org/docs.git', source: 'local-prefix' }
  );
});

test('resolveEffectiveUrl keeps the committed URL when the prefix does not match', () => {
  const overrides = {
    prefixRewrite: { from: 'https://github.com/', to: 'http://192.168.50.148:30500/' },
    byPath: new Map(),
    warnings: []
  };

  assert.deepEqual(
    resolveEffectiveUrl({ path: 'repos/mirror', url: 'https://gitlab.example.com/team/mirror.git' }, overrides),
    { url: 'https://gitlab.example.com/team/mirror.git', source: 'committed' }
  );
});

test('resolveEffectiveUrl returns the committed URL when there are no overrides', () => {
  assert.deepEqual(
    resolveEffectiveUrl({ path: 'repos/docs', url: 'https://github.com/HagiCode-org/docs.git' }),
    { url: 'https://github.com/HagiCode-org/docs.git', source: 'committed' }
  );
});

test('findUnmatchedOverrideWarnings reports a per-path entry that matches no committed repository', () => {
  const overrides = {
    prefixRewrite: null,
    byPath: new Map([
      ['repos/web', 'http://mirror.local/web.git'],
      ['repos/removed-repo', 'http://mirror.local/removed.git']
    ]),
    warnings: []
  };

  const warnings = findUnmatchedOverrideWarnings(overrides, [{ path: 'repos/web', url: 'https://github.com/x/web.git' }]);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /repos\/removed-repo/);
  // The unmatched entry has no effect on resolution of committed repositories
  assert.deepEqual(
    resolveEffectiveUrl({ path: 'repos/web', url: 'https://github.com/x/web.git' }, overrides),
    { url: 'http://mirror.local/web.git', source: 'local-path' }
  );
});

test('cloneRepo clones from the override URL and logs its source', async () => {
  const monoRoot = createTempDirectory('clone-repos-');
  const overrides = {
    prefixRewrite: null,
    byPath: new Map([['repos/demo', 'http://192.168.50.148:30500/example/demo.git']]),
    warnings: []
  };
  const executedCommands = [];

  const { result, logged } = await withSilencedConsoleLog(() =>
    cloneRepo(
      {
        displayName: 'Demo Repository',
        url: 'https://github.com/example/demo.git',
        path: 'repos/demo'
      },
      monoRoot,
      {
        overrides,
        execCommandFn: async (command, options = {}) => {
          executedCommands.push({ command, cwd: options.cwd });
          return { stdout: '', stderr: '' };
        },
        checkUrlAccessibleFn: async () => true,
        verifyAgentsMdFn: async () => true
      }
    )
  );

  assert.deepEqual(result, { cloned: true });
  assert.deepEqual(executedCommands, [
    {
      command: 'git clone "http://192.168.50.148:30500/example/demo.git" "repos/demo"',
      cwd: monoRoot
    }
  ]);
  assert.ok(logged.some((line) => line.includes('[source: local-path]')));
  assert.ok(logged.some((line) => line.includes('http://192.168.50.148:30500/example/demo.git')));
});

test('cloneRepo clones from the committed URL and logs the committed source without overrides', async () => {
  const monoRoot = createTempDirectory('clone-repos-');
  const executedCommands = [];

  const { logged } = await withSilencedConsoleLog(() =>
    cloneRepo(
      {
        displayName: 'Demo Repository',
        url: 'https://github.com/example/demo.git',
        path: 'repos/demo'
      },
      monoRoot,
      {
        execCommandFn: async (command) => {
          executedCommands.push(command);
          return { stdout: '', stderr: '' };
        },
        verifyAgentsMdFn: async () => true
      }
    )
  );

  assert.deepEqual(executedCommands, ['git clone "https://github.com/example/demo.git" "repos/demo"']);
  assert.ok(logged.some((line) => line.includes('[source: committed]')));
});

test('cloneRepo checks optional repository accessibility with the effective URL', async () => {
  const monoRoot = createTempDirectory('clone-repos-');
  const overrides = {
    prefixRewrite: { from: 'https://github.com/', to: 'http://192.168.50.148:30500/' },
    byPath: new Map(),
    warnings: []
  };
  const checkedUrls = [];

  await withSilencedConsoleLog(() =>
    cloneRepo(
      {
        displayName: 'Optional Repository',
        url: 'https://github.com/example/optional.git',
        path: 'repos/optional',
        optional: true
      },
      monoRoot,
      {
        overrides,
        checkUrlAccessibleFn: async (url) => {
          checkedUrls.push(url);
          return false;
        },
        execCommandFn: async () => {
          throw new Error('clone must not run when the optional repository is not accessible');
        }
      }
    )
  );

  assert.deepEqual(checkedUrls, ['http://192.168.50.148:30500/example/optional.git']);
});

async function withSilencedConsoleLog(fn) {
  const originalLog = console.log;
  const originalWarn = console.warn;
  const originalError = console.error;
  const logged = [];
  console.log = (...args) => logged.push(args.join(' '));
  console.warn = (...args) => logged.push(args.join(' '));
  console.error = () => {};
  try {
    const result = await fn();
    return { result, logged };
  } finally {
    console.log = originalLog;
    console.warn = originalWarn;
    console.error = originalError;
  }
}
