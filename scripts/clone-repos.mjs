#!/usr/bin/env node

/**
 * Clone script for Chengdu Mono repositories
 * This script clones all repositories defined in .hagicode/monospecs.yaml
 *
 * Each repository is cloned from its effective URL. The committed `url` is used
 * unless the git-ignored .hagicode/monospecs.local.yaml overrides it (per-path
 * `url`, or a `urlPrefixRewrite` from/to pair). Precedence: per-path override,
 * then prefix rewrite, then the committed URL. A missing or invalid local file
 * falls back to the committed URLs with a warning.
 */

import { promises as fs } from 'fs';
import { exec } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import process from 'process';
import { fileURLToPath, pathToFileURL } from 'url';
import yaml from 'js-yaml';

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_PATH = path.join(__dirname, '..', '.hagicode', 'monospecs.yaml');
const LOCAL_CONFIG_RELATIVE_PATH = path.join('.hagicode', 'monospecs.local.yaml');

const URL_SOURCE_COMMITTED = 'committed';
const URL_SOURCE_LOCAL_PATH = 'local-path';
const URL_SOURCE_LOCAL_PREFIX = 'local-prefix';

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }

  return import.meta.url === pathToFileURL(process.argv[1]).href;
}

/**
 * Empty override set: every repository keeps its committed URL.
 */
function createEmptyOverrides() {
  return { prefixRewrite: null, byPath: new Map(), warnings: [] };
}

/**
 * Load URL overrides from .hagicode/monospecs.local.yaml.
 * A missing file means no overrides. An unreadable or invalid file means no
 * overrides plus a warning. Invalid entries are skipped with a warning.
 */
export async function loadLocalOverrides(monoRoot, { fsModule = fs } = {}) {
  const overrides = createEmptyOverrides();
  const localPath = path.join(monoRoot, LOCAL_CONFIG_RELATIVE_PATH);

  let content;
  try {
    content = await fsModule.readFile(localPath, 'utf-8');
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      overrides.warnings.push(`Cannot read ${LOCAL_CONFIG_RELATIVE_PATH} (${error.message}); using committed URLs.`);
    }
    return overrides;
  }

  let parsed;
  try {
    parsed = yaml.load(content);
  } catch (error) {
    overrides.warnings.push(`Invalid YAML in ${LOCAL_CONFIG_RELATIVE_PATH} (${error.message}); using committed URLs.`);
    return overrides;
  }

  if (parsed === undefined || parsed === null) {
    return overrides;
  }

  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    overrides.warnings.push(`${LOCAL_CONFIG_RELATIVE_PATH} must be a YAML mapping; using committed URLs.`);
    return overrides;
  }

  const rewrite = parsed.urlPrefixRewrite;
  if (rewrite !== undefined && rewrite !== null) {
    if (typeof rewrite === 'object' && typeof rewrite.from === 'string' && rewrite.from !== '' && typeof rewrite.to === 'string') {
      overrides.prefixRewrite = { from: rewrite.from, to: rewrite.to };
    } else {
      overrides.warnings.push('urlPrefixRewrite needs non-empty string "from" and string "to"; ignored.');
    }
  }

  const entries = parsed.repositories;
  if (entries !== undefined && entries !== null) {
    if (!Array.isArray(entries)) {
      overrides.warnings.push(`repositories must be a list in ${LOCAL_CONFIG_RELATIVE_PATH}; ignored.`);
    } else {
      entries.forEach((entry, index) => {
        const entryPath = typeof entry?.path === 'string' ? entry.path.trim() : '';
        const entryUrl = typeof entry?.url === 'string' ? entry.url.trim() : '';

        if (!entryPath || !entryUrl) {
          overrides.warnings.push(`repositories[${index}] needs a non-empty path and url; ignored.`);
          return;
        }

        if (overrides.byPath.has(entryPath)) {
          overrides.warnings.push(`Duplicate override for "${entryPath}"; the first entry is kept.`);
          return;
        }

        overrides.byPath.set(entryPath, entryUrl);
      });
    }
  }

  return overrides;
}

/**
 * Warn about per-path overrides that match no committed repository. They have no effect.
 */
export function findUnmatchedOverrideWarnings(overrides, repositories) {
  const committedPaths = new Set(repositories.map((repo) => repo?.path));

  return [...overrides.byPath.keys()]
    .filter((repoPath) => !committedPaths.has(repoPath))
    .map((repoPath) => `Override for "${repoPath}" matches no committed repository; ignored.`);
}

/**
 * Resolve the URL to clone from. Precedence: per-path override, then prefix
 * rewrite (when the committed URL starts with `from`), then the committed URL.
 */
export function resolveEffectiveUrl(repo, overrides = createEmptyOverrides()) {
  const committedUrl = repo?.url;

  const perPathUrl = overrides.byPath?.get(repo?.path);
  if (perPathUrl) {
    return { url: perPathUrl, source: URL_SOURCE_LOCAL_PATH };
  }

  const rewrite = overrides.prefixRewrite;
  if (rewrite && typeof committedUrl === 'string' && committedUrl.startsWith(rewrite.from)) {
    return { url: rewrite.to + committedUrl.slice(rewrite.from.length), source: URL_SOURCE_LOCAL_PREFIX };
  }

  return { url: committedUrl, source: URL_SOURCE_COMMITTED };
}

/**
 * Execute a shell command
 */
async function execCommand(command, options = {}) {
  try {
    const { stdout, stderr } = await execAsync(command, {
      stdio: 'inherit',
      ...options
    });
    return { stdout: stdout?.trim(), stderr: stderr?.trim() };
  } catch (error) {
    throw error;
  }
}

/**
 * Check if a folder already exists
 */
export async function directoryExists(targetPath, { fsModule = fs } = {}) {
  try {
    const stats = await fsModule.stat(targetPath);
    return stats.isDirectory();
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

/**
 * Check if a folder is a git repository
 */
export async function isGitRepository(targetPath, { execCommandFn = execCommand } = {}) {
  try {
    await execCommandFn('git rev-parse --git-dir', { cwd: targetPath });
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Check if a URL is accessible
 */
async function checkUrlAccessible(url) {
  try {
    // Use git ls-remote to check if repository exists
    const { stdout } = await execAsync(`git ls-remote "${url}" HEAD`, {
      stdio: 'pipe'
    });
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Verify AGENTS.md file exists in a repository
 */
async function verifyAgentsMd(repoPath) {
  const agentsPath = path.join(repoPath, 'AGENTS.md');
  try {
    await fs.access(agentsPath);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Clone a single repository
 */
export async function cloneRepo(
  repo,
  monoRoot,
  {
    fsModule = fs,
    execCommandFn = execCommand,
    checkUrlAccessibleFn = checkUrlAccessible,
    verifyAgentsMdFn = verifyAgentsMd,
    overrides = createEmptyOverrides()
  } = {}
) {
  const { displayName, path: repoPath, type, optional } = repo;
  const fullPath = path.join(monoRoot, repoPath);
  const { url, source: urlSource } = resolveEffectiveUrl(repo, overrides);

  // Format repo type for display
  const typeDisplay = type ? ` [${type}]` : '';
  console.log(`\n📦 Processing: ${displayName}${typeDisplay}`);
  console.log(`  🔗 URL: ${url} [source: ${urlSource}]`);

  const repoDirectoryExists = await directoryExists(fullPath, { fsModule });
  if (repoDirectoryExists) {
    const repoIsGitDirectory = await isGitRepository(fullPath, { execCommandFn });

    if (repoIsGitDirectory) {
      console.log(`  ✅ Already exists as git repository: ${repoPath}`);

      if (type && type.includes('frontend')) {
        const hasAgentsMd = await verifyAgentsMdFn(fullPath);
        if (hasAgentsMd) {
          console.log(`  📄 AGENTS.md found`);
        } else {
          console.log(`  ⚠️  AGENTS.md not found (recommended for web repositories)`);
        }
      }

      return { skipped: true, existing: true };
    }

    console.log(`  ⚠️  Directory exists but is not a git repository: ${repoPath}`);
    console.log(`  💡 Skipping. Remove or rename the directory to clone.`);
    return { skipped: true };
  }

  // Check if this is an optional repository
  if (optional) {
    const urlExists = await checkUrlAccessibleFn(url);
    if (!urlExists) {
      console.log(`  ⏭️  Skipped (optional, repository not accessible): ${url}`);
      return { skipped: true, optional: true };
    }
  }

  // Create parent directory if needed
  const parentDir = path.dirname(fullPath);
  try {
    await fsModule.mkdir(parentDir, { recursive: true });
  } catch (mkdirError) {
    // Ignore if already exists
  }

  // Clone the repository
  try {
    await execCommandFn(`git clone "${url}" "${repoPath}"`, {
      cwd: monoRoot
    });
    console.log(`  ✅ Cloned: ${url} -> ${repoPath}`);

    // Verify AGENTS.md for web repositories
    if (type && type.includes('frontend')) {
      const hasAgentsMd = await verifyAgentsMdFn(fullPath);
      if (hasAgentsMd) {
        console.log(`  📄 AGENTS.md found`);
      } else {
        console.log(`  ⚠️  AGENTS.md not found (recommended for web repositories)`);
      }
    }

    return { cloned: true };
  } catch (cloneError) {
    console.error(`  ❌ Failed to clone ${displayName}:`, cloneError.message);
    throw cloneError;
  }
}

/**
 * Main function
 */
export async function main() {
  const monoRoot = path.join(__dirname, '..');

  try {
    // Read .hagicode/monospecs.yaml config
    const configContent = await fs.readFile(CONFIG_PATH, 'utf-8');
    let config;

    try {
      config = yaml.load(configContent);
    } catch (yamlError) {
      console.error('\n❌ Error: Failed to parse .hagicode/monospecs.yaml');
      console.error(`  ${yamlError.message}`);
      process.exit(1);
    }

    // Check for repositories configuration
    if (!config.repositories || !Array.isArray(config.repositories)) {
      console.error('\n❌ Error: No repositories configuration found in .hagicode/monospecs.yaml');
      console.error('  Please add a "repositories" array to your .hagicode/monospecs.yaml file.');
      console.error('\n  Example:');
      console.error('  repositories:');
      console.error('    - path: "repos/example"');
      console.error('      url: "https://github.com/org/example.git"');
      console.error('      displayName: "Example Repository"');
      process.exit(1);
    }

    console.log('🚀 Chengdu Mono - Repository Clone Script');
    console.log(`📂 Monorepo root: ${monoRoot}`);
    console.log(`📋 Found ${config.repositories.length} repositories to process`);

    // Load local URL overrides once; a missing or invalid file falls back to committed URLs
    const overrides = await loadLocalOverrides(monoRoot);
    overrides.warnings.push(...findUnmatchedOverrideWarnings(overrides, config.repositories));
    for (const warning of overrides.warnings) {
      console.warn(`⚠️  ${warning}`);
    }
    if (overrides.byPath.size > 0 || overrides.prefixRewrite) {
      console.log(`🔀 Local URL overrides active (${LOCAL_CONFIG_RELATIVE_PATH})`);
    }

    // Clone each repository
    let successCount = 0;
    let skipCount = 0;
    let optionalSkipCount = 0;
    let failCount = 0;

    for (const repo of config.repositories) {
      try {
        const result = await cloneRepo(repo, monoRoot, { overrides });

        if (result?.optional) {
          optionalSkipCount++;
        } else if (result?.skipped) {
          skipCount++;
        } else {
          successCount++;
        }
      } catch (error) {
        failCount++;
      }
    }

    // Summary
    console.log('\n' + '='.repeat(50));
    console.log('📊 Summary:');
    console.log(`  ✅ Successfully processed: ${successCount}`);
    console.log(`  ⏭️  Skipped (already exists): ${skipCount}`);
    console.log(`  📋 Skipped (optional, not available): ${optionalSkipCount}`);
    console.log(`  ❌ Failed: ${failCount}`);
    console.log('='.repeat(50));

    if (failCount > 0) {
      process.exit(1);
    }
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  }
}

if (isMainModule()) {
  main();
}
