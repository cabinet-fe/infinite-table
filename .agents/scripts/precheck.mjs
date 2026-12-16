#!/usr/bin/env node
// 在仓库根执行 node .agents/scripts/precheck.mjs，核对项目文档、根索引和本地任务目录。

import fs from 'node:fs';

const REQUIRED_SCRIPTS = ['spec-files.mjs', 'cooking.mjs'];

const CODE_ONLY_DOCS = [
  '.agents/docs/ARCHITECTURE.md',
  '.agents/docs/DEV-STANDARDS.md',
  '.agents/docs/CODE-MAP.md',
];

const ALL_CATEGORY_DOCS = ['.agents/docs/PROJECT.md', '.agents/docs/INSTRUCTIONS.md'];

process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
});

function readCategory() {
  const content = fs.readFileSync('.agents/docs/PROJECT.md', 'utf8');
  const match = content.match(/类别[：:]\s*(\S+)/);
  if (!match) return null;
  if (match[1].includes('非代码')) return '非代码';
  if (match[1].includes('代码')) return '代码';
  return null;
}

function gitignoreToRegex(pattern) {
  let out = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') {
      out += '[^/]*';
    } else if (c === '?') {
      out += '[^/]';
    } else {
      out += /[\\^$.*+?()[\]{}|]/.test(c) ? `\\${c}` : c;
    }
  }
  return new RegExp(`${out}$`);
}

function parseGitignore(content) {
  const rules = [];
  for (const raw of content.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1).trim();
    }
    line = line.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!line) continue;
    rules.push({ negated, scoped: line.includes('/'), regex: gitignoreToRegex(line) });
  }
  return rules;
}

// 目录被忽略 = 其自身或任一祖先前缀被规则命中；按 gitignore 语义，后面的规则覆盖前面的
function ignores(rules, dir) {
  const prefixes = [];
  const segs = dir.split('/');
  for (let i = 1; i <= segs.length; i += 1) prefixes.push(segs.slice(0, i).join('/'));
  let ignored = false;
  for (const rule of rules) {
    for (const prefix of prefixes) {
      const candidate = rule.scoped ? prefix : prefix.split('/').pop();
      if (rule.regex.test(candidate)) {
        ignored = !rule.negated;
        break;
      }
    }
  }
  return ignored;
}

function main() {
  const failures = [];

  const category = fs.existsSync('.agents/docs/PROJECT.md') ? readCategory() : null;
  if (!category) {
    failures.push('.agents/docs/PROJECT.md 缺失或未写明有效类别（代码 / 非代码）');
  }

  const requiredDocs = category === '代码'
    ? [...ALL_CATEGORY_DOCS, ...CODE_ONLY_DOCS]
    : ALL_CATEGORY_DOCS;
  const index = fs.existsSync('AGENTS.md') ? fs.readFileSync('AGENTS.md', 'utf8') : '';
  if (!index) failures.push('根 AGENTS.md 缺失或为空');
  const indexedDocs = new Set(index.match(/\.agents\/docs\/[\w.-]+\.md/g));
  for (const doc of requiredDocs) {
    if (!indexedDocs.has(doc)) failures.push(`AGENTS.md 缺少 ${doc} 的索引`);
  }
  for (const doc of indexedDocs) {
    if (!fs.existsSync(doc)) failures.push(`${doc} 不存在`);
  }

  for (const script of REQUIRED_SCRIPTS) {
    if (!fs.existsSync(`.agents/scripts/${script}`)) {
      failures.push(`.agents/scripts/${script} 不存在`);
    }
  }

  if (!fs.existsSync('.agents/cooking')) {
    failures.push('.agents/cooking/ 不存在');
  }

  if (!fs.existsSync('.gitignore')) {
    failures.push('.gitignore 不存在（需忽略 .agents/cooking/）');
  } else {
    const rules = parseGitignore(fs.readFileSync('.gitignore', 'utf8'));
    if (!ignores(rules, '.agents/cooking')) {
      failures.push('.gitignore 未忽略 .agents/cooking/');
    }
    for (const dir of ['.agents/docs', '.agents/scripts']) {
      if (ignores(rules, dir)) {
        failures.push(`.gitignore 不应忽略 ${dir}/`);
      }
    }
  }

  if (failures.length === 0) {
    process.stdout.write(`PASS\n类别：${category}\n`);
    return;
  }
  process.stdout.write('FAIL\n缺失项：\n');
  for (const item of failures) {
    process.stdout.write(`- ${item}\n`);
  }
  process.stdout.write('提示：执行 setup 完成初始化或修复上述缺失项。\n');
  process.exit(1);
}

main();
