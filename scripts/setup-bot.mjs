#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOUL_SRC = path.resolve(__dirname, '..', 'bot', 'SOUL.md');

function parseArgs(argv) {
  const out = { botName: '经验总结', dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--bot-name' && i + 1 < argv.length) out.botName = argv[++i];
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function findMatchingBotDir(botName) {
  const botsRoot = path.join(os.homedir(), '.orca', 'bots');
  if (!fs.existsSync(botsRoot)) return null;
  for (const entry of fs.readdirSync(botsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const botJsonPath = path.join(botsRoot, entry.name, 'bot.json');
    if (!fs.existsSync(botJsonPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(botJsonPath, 'utf8'));
      const name = String(meta?.name || meta?.displayName || '').trim();
      if (name === botName) {
        return path.join(botsRoot, entry.name);
      }
    } catch {
      // ignore invalid bot.json
    }
  }
  return null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/setup-bot.mjs [--bot-name "经验总结"] [--dry-run]');
    return;
  }

  const targetDir = findMatchingBotDir(args.botName);
  if (!targetDir) {
    console.log(`未在本机找到名为「${args.botName}」的 Orca Bot。`);
    console.log('请先在 Orca 中创建一个同名 Bot，然后重新运行：');
    console.log(`  node scripts/setup-bot.mjs --bot-name "${args.botName}"`);
    process.exitCode = 1;
    return;
  }

  const soulDst = path.join(targetDir, 'SOUL.md');
  const nextSoul = fs.readFileSync(SOUL_SRC, 'utf8');

  if (args.dryRun) {
    console.log(`[dry-run] 将把 bot/SOUL.md 写入：${soulDst}（如已存在会先创建带时间戳备份）`);
    return;
  }

  if (fs.existsSync(soulDst)) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const bakPath = path.join(targetDir, `SOUL.md.bak.${stamp}`);
    fs.copyFileSync(soulDst, bakPath);
    console.log(`已备份旧 SOUL.md → ${bakPath}`);
  }

  fs.writeFileSync(soulDst, nextSoul, 'utf8');
  console.log(`✅ 已成功为「${args.botName}」绑定 H2A-Playbook SOUL.md：${soulDst}`);
}

main();
