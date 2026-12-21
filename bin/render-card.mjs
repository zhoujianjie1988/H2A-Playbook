#!/usr/bin/env node
import { renderExperienceCard } from '../src/core/renderer.mjs';
import { resolveExperienceDir } from '../src/core/store.mjs';

function parseArgs(argv) {
  const args = {
    mode: 'index',
    id: '',
    file: '',
    theme: '',
    tag: '',
    query: '',
    hash: '',
    title: '',
    dir: '',
    scratchDir: '',
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mode' && i + 1 < argv.length) args.mode = argv[++i];
    else if (a === '--id' && i + 1 < argv.length) args.id = argv[++i];
    else if (a === '--file' && i + 1 < argv.length) args.file = argv[++i];
    else if (a === '--theme' && i + 1 < argv.length) args.theme = argv[++i];
    else if (a === '--tag' && i + 1 < argv.length) args.tag = argv[++i];
    else if (a === '--query' && i + 1 < argv.length) args.query = argv[++i];
    else if (a === '--hash' && i + 1 < argv.length) args.hash = argv[++i];
    else if (a === '--title' && i + 1 < argv.length) args.title = argv[++i];
    else if (a === '--dir' && i + 1 < argv.length) args.dir = argv[++i];
    else if (a === '--scratch-dir' && i + 1 < argv.length) args.scratchDir = argv[++i];
    else if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      'Usage: render-card.mjs --mode <index|inbox|item|report> [--id EXP-001] [--theme t] [--tag tag] [--query q] [--hash sha] [--scratch-dir dir] [--json]\n'
    );
    return;
  }
  const res = renderExperienceCard({
    expDir: resolveExperienceDir(args.dir),
    mode: args.mode,
    id: args.id,
    file: args.file,
    theme: args.theme,
    tag: args.tag,
    query: args.query,
    hash: args.hash,
    title: args.title,
    scratchDir: args.scratchDir,
  });
  if (!res.ok && !res.skipped) process.exitCode = 1;
  if (args.json || res.skipped || !res.ok) {
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  } else {
    process.stdout.write(res.directive + '\n');
  }
}

main();
