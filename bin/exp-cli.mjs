#!/usr/bin/env node
import {
  commitChanges,
  getCommitDiff,
  getHistory,
  initStoreIfNeeded,
  rebuildIndex,
  resolveExperienceDir,
  shouldAutoOptimize,
  undoCommit,
} from '../src/core/store.mjs';

function parseArgs(argv) {
  const args = { _: [], dir: '', message: '', hash: '', limit: 12, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dir' && i + 1 < argv.length) args.dir = argv[++i];
    else if ((a === '--message' || a === '-m') && i + 1 < argv.length) args.message = argv[++i];
    else if (a === '--hash' && i + 1 < argv.length) args.hash = argv[++i];
    else if (a === '--limit' && i + 1 < argv.length) args.limit = Math.max(1, parseInt(argv[++i], 10) || 12);
    else if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else args._.push(a);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'rebuild-index';
  const expDir = resolveExperienceDir(args.dir);

  if (args.help) {
    process.stdout.write(
      [
        'Usage: exp-cli.mjs <command> [options]',
        'Commands:',
        '  init                            Cold-start initialize store, POLICY.md, 3 starter cards, Git repo',
        '  rebuild-index                   Rebuild INDEX.md from flat cards/*.md',
        '  commit --message "<msg>"        Rebuild INDEX.md and commit changes to local Git',
        '  history [--limit 12]            List recent Git snapshots as JSON',
        '  diff [--hash <sha>]             Show diff/stat for a commit',
        '  undo [--hash <sha>]             Safely revert a commit (defaults to HEAD)',
        '  precheck [--json]               Exit 0 if auto-optimization has new work, else 1',
        '',
      ].join('\n')
    );
    return;
  }

  let out;
  if (cmd === 'init') {
    out = initStoreIfNeeded(expDir);
  } else if (cmd === 'rebuild-index') {
    out = rebuildIndex(expDir);
  } else if (cmd === 'commit') {
    out = commitChanges(expDir, args.message);
  } else if (cmd === 'history') {
    out = { ok: true, commits: getHistory(expDir, args.limit) };
  } else if (cmd === 'diff') {
    out = getCommitDiff(expDir, args.hash);
    if (!out.ok) process.exitCode = 1;
  } else if (cmd === 'undo') {
    out = undoCommit(expDir, args.hash);
    if (!out.ok) process.exitCode = 1;
  } else if (cmd === 'precheck') {
    const check = shouldAutoOptimize(expDir);
    if (args.json) process.stdout.write(JSON.stringify(check, null, 2) + '\n');
    else process.stdout.write(`${check.shouldRun ? 'RUN' : 'SKIP'}: ${check.reason}\n`);
    process.exitCode = check.shouldRun ? 0 : 1;
    return;
  } else {
    out = { ok: false, code: 'UNKNOWN_COMMAND', message: `Unknown command: ${cmd}` };
    process.exitCode = 1;
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

main();
