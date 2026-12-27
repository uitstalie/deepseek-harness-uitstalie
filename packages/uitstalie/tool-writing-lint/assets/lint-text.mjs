#!/usr/bin/env node
// lint-text v0.1 —— 文字层机检（禁词/句式/规格/引用/图注），零依赖，读 rules.yaml
//
// 用法：
//   node lint-text.mjs <file...> [--rules rules.yaml] [--json] [--no-info] [--check-rules]
//
// 退出码：0 = 无 error；1 = 有 error；2 = 用法或规则解析失败。
// --json 输出包含 promptOnly：当前规则文件里只能靠判断、脚本不查的规则原文。
//
// 设计约定：
//   - rules.yaml 是唯一事实源；本文件只含结构性正则（路径、标签、CSS 取值），不含内容词表。
//   - html 用"等长掩码"：style/script/注释替换成等长空格，标签替换成空格，因此命中位置
//     可以直接换算成行号，不需要在解析后的文本里回溯。
//   - 严重级：error 挡交付；warn 提示；info 只报计数（如超长句）。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '0.1';
const TAGS = ['div', 'section', 'main', 'figure', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'ul', 'ol', 'li', 'p', 'h1', 'h2', 'h3', 'nav', 'header', 'footer', 'blockquote', 'dl', 'dt', 'dd'];

// 结构性正则（与内容无关，不入 rules.yaml）
// 盘符路径两种写法等价：D:\\x 与 D:/x 都算本地路径（对齐 static-check.js v1 的 'D:\\\\' 与 'D:/' 两项）
const RE_LOCAL_PATH = /[A-Za-z]:[\\/]|\/(?:home|Users)\/[^\s"'<>)]*/g;
const RE_REF = /(?:src|href)="([^"]+)"/g;
const RE_COLOR_DECL = /(?:^|[;{\s])color\s*:\s*([^;}]+)/gi;

// ---------------------------------------------------------------- 参数
const argv = process.argv.slice(2);
// 带值的选项：其值不是输入文件，不能落进 files。
const VALUE_OPTIONS = new Set(['rules']);
const files = [];
const options = new Map();
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (!arg.startsWith('--')) { files.push(arg); continue; }
  const name = arg.slice(2);
  if (VALUE_OPTIONS.has(name)) {
    if (i + 1 >= argv.length) { console.error(`选项 --${name} 缺少取值`); process.exit(2); }
    options.set(name, argv[i + 1]);
    i += 1;
    continue;
  }
  options.set(name, true);
}
const flag = (n) => options.get(n) === true;
const opt = (n, d) => {
  const value = options.get(n);
  return value === undefined ? d : value;
};

// ---------------------------------------------------------------- 迷你 YAML
// 只支持本仓库用到的子集：缩进映射、标量、`- ` 列表、`[a, b]` 行内列表、# 注释。
function parseScalar(s) {
  const v = s.trim();
  if (!v) return '';
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((x) => parseScalar(x));
  }
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return Number(v);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

function stripComment(line) {
  let inS = false, inD = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS) inD = !inD;
    else if (c === '#' && !inS && !inD && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

// 词表/正则里含逗号，所以列表必须是块列表，不能用 flow 数组承载正则
function tokenizeYaml(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = stripComment(raw);
    if (!l.trim()) continue;
    out.push({ indent: l.match(/^ */)[0].length, text: l.trim() });
  }
  return out;
}

function parseBlock(toks, i, indent) {
  if (i < toks.length && toks[i].text.startsWith('- ') && toks[i].indent === indent) {
    const arr = [];
    while (i < toks.length && toks[i].indent === indent && toks[i].text.startsWith('- ')) {
      arr.push(parseScalar(toks[i].text.slice(2)));
      i++;
    }
    return [arr, i];
  }
  const obj = {};
  while (i < toks.length && toks[i].indent === indent) {
    const m = toks[i].text.match(/^([^:]+):(.*)$/);
    if (!m) throw new Error(`无法解析的行: ${toks[i].text}`);
    const key = m[1].trim().replace(/^['"]|['"]$/g, '');
    const rest = m[2].trim();
    i++;
    if (rest !== '') { obj[key] = parseScalar(rest); continue; }
    if (i < toks.length && toks[i].indent > indent) {
      const [child, next] = parseBlock(toks, i, toks[i].indent);
      obj[key] = child;
      i = next;
    } else {
      obj[key] = null;
    }
  }
  return [obj, i];
}

function parseYaml(text) {
  const toks = tokenizeYaml(text);
  const [node, i] = parseBlock(toks, 0, toks.length ? toks[0].indent : 0);
  if (i !== toks.length) throw new Error(`解析残留 ${toks.length - i} 行，检查缩进`);
  return node;
}

function loadRules(p) {
  const rules = parseYaml(fs.readFileSync(p, 'utf8'));
  const need = ['meta', 'spec', 'thresholds', 'groups', 'patterns'];
  const missing = need.filter((k) => !rules[k]);
  if (missing.length) throw new Error(`rules 缺段: ${missing.join(', ')}`);
  for (const [k, v] of Object.entries(rules.groups)) if (!Array.isArray(v)) throw new Error(`groups.${k} 不是列表`);
  if (!Array.isArray(rules.spec.palette) || rules.spec.palette.length !== 5) throw new Error('spec.palette 应为 5 阶');
  if (!Array.isArray(rules.patterns.parallel)) throw new Error('patterns.parallel 应为列表');
  if (rules.prompt_only !== undefined) {
    if (!Array.isArray(rules.prompt_only)) throw new Error('prompt_only 应为字符串列表');
    for (let i = 0; i < rules.prompt_only.length; i += 1) {
      const rule = rules.prompt_only[i];
      if (typeof rule !== 'string' || rule.trim() === '') throw new Error(`prompt_only[${i}] 应为非空字符串`);
    }
  }
  rules.scopes = rules.scopes || {};
  rules.scope_groups = rules.scope_groups || {};
  rules.headings = rules.headings || {};
  return rules;
}

// ---------------------------------------------------------------- 文本准备
function lineStarts(s) {
  const out = [0];
  for (let i = 0; i < s.length; i++) if (s[i] === '\n') out.push(i + 1);
  return out;
}
function lineOf(starts, off) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= off) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

const blank = (m) => m.replace(/[^\n]/g, ' ');

function prepare(raw, kind) {
  let masked = raw;
  if (kind === 'html') {
    masked = raw
      .replace(/<!--[\s\S]*?-->/g, blank)
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, blank)
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, blank);
  } else if (kind === 'md') {
    masked = raw.replace(/```[\s\S]*?```/g, blank).replace(/`[^`\n]*`/g, blank);
  }
  // plain：标签/标记换成空格，长度不变
  let plain = masked;
  if (kind === 'html') plain = masked.replace(/<[^>]*>/g, blank);
  else if (kind === 'md') plain = masked.replace(/^#{1,6}\s/gm, (m) => ' '.repeat(m.length));
  return { masked, plain, starts: lineStarts(raw) };
}

// ---------------------------------------------------------------- 命中收集
const hits = [];
function add(sev, check, off, excerpt, extra = '') {
  hits.push({ sev, check, off, excerpt, extra });
}

function scanWords(text, words, group, sev, check, window, starts) {
  for (const w of words) {
    if (!w) continue;
    let idx = window[0];
    while ((idx = text.indexOf(w, idx)) !== -1 && idx < window[1]) {
      // 词边界：中文不分词，但避免把 "值得" 命中在英文单词里
      add(sev, check, idx, w, group);
      idx += w.length;
    }
  }
}

function scanRegex(text, res, sev, check, window) {
  for (const re of res) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) && m.index < window[1]) {
      if (m.index < window[0]) continue;
      add(sev, check, m.index, m[0]);
    }
  }
}

// ---------------------------------------------------------------- html 检查
function scopeWindows(rules, prepared, raw) {
  const wins = {};
  for (const [name, def] of Object.entries(rules.scopes)) {
    const a = def.start_id ? prepared.masked.indexOf(`id="${def.start_id}"`) : -1;
    const b = def.end_id ? prepared.masked.indexOf(`id="${def.end_id}"`) : -1;
    if (a < 0) continue;
    wins[name] = [a, b > a ? b : prepared.masked.length];
  }
  return wins;
}

function windowsFor(group, rules, wins) {
  const names = Object.entries(rules.scope_groups)
    .filter(([, groups]) => Array.isArray(groups) && groups.includes(group))
    .map(([scope]) => scope);
  const out = [];
  for (const n of names) {
    if (n === 'global') out.push([0, Infinity]);
    else if (wins[n]) out.push(wins[n]);
  }
  if (!out.length) out.push([0, Infinity]);
  return out;
}

function checkSpec(rules, raw, p) {
  const styles = [...raw.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  const f = rules.spec.font;
  for (const tag of ['h1', 'h2', 'h3']) {
    const px = f[tag];
    const re = new RegExp(`(?:^|[},])\\s*${tag}\\s*\\{([^}]*)\\}`, 'i');
    const m = styles.match(re);
    const size = m && m[1].match(/font-size\s*:\s*(\d+)px/i);
    if (!size || Number(size[1]) !== px) add('error', 'spec.font', 0, `${tag} 应为 ${px}px，实际 ${size ? size[1] : '未声明'}`);
  }
  const bodyM = styles.match(/(?:^|[},])\s*body\s*\{([^}]*)\}/i);
  if (!bodyM || !new RegExp(`font-size\\s*:\\s*${f.body}px`, 'i').test(bodyM[1])) add('error', 'spec.font', 0, `正文应为 ${f.body}px`);
  if (!/line-height/.test(bodyM ? bodyM[1] : '')) add('warn', 'spec.font', 0, '正文未声明 line-height');
  if (!new RegExp(`height\\s*:\\s*${f.rule}px`, 'i').test(styles)) add('error', 'spec.font', 0, `分割线应为 ${f.rule}px`);
  for (const hex of rules.spec.palette) {
    if (!styles.toLowerCase().includes(hex.toLowerCase())) add('error', 'spec.palette', 0, `色板缺 ${hex}`);
  }
  for (const m of styles.matchAll(RE_COLOR_DECL)) {
    const val = m[1].trim().toLowerCase();
    const ok = /^(#[0-9a-f]{3}\b|black|white|#000|#fff|rgb\(\s*0+\s*,\s*0+\s*,\s*0+\s*\)|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\)|inherit|currentcolor|var\(|unset|transparent)/.test(val);
    if (!ok) add('error', 'spec.ink', 0, `文字色应为纯黑白: ${val}`);
  }
  // 引用命中 / 外链 / base64
  let missing = 0, external = 0, b64 = 0;
  for (const m of p.masked.matchAll(RE_REF)) {
    const u = m[1];
    if (u.startsWith('data:')) { b64++; continue; }
    if (/^https?:/i.test(u)) { external++; continue; }
    if (u.startsWith('#')) continue;
    const target = path.resolve(path.dirname(FILE_CUR), decodeURI(u.split('#')[0]));
    if (!fs.existsSync(target)) { missing++; add('error', 'refs.missing', m.index, u); }
  }
  if (external) add('error', 'refs.external', 0, `外链 ${external} 处`);
  if (b64) add('error', 'refs.base64', 0, `base64 内嵌 ${b64} 处`);
  // 标签配平
  for (const t of TAGS) {
    const open = (p.masked.match(new RegExp(`<${t}\\b`, 'gi')) || []).length;
    const close = (p.masked.match(new RegExp(`</${t}>`, 'gi')) || []).length;
    if (open !== close) add('error', 'tags.balance', 0, `<${t}> 开 ${open} 关 ${close}`);
  }
  // 图注
  const caps = [...p.masked.matchAll(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi)];
  const imgs = (p.masked.match(/<img\b/gi) || []).length;
  if (caps.length !== imgs) add('warn', 'fig.caption', 0, `img ${imgs} 个、figcaption ${caps.length} 个`);
  caps.forEach((c, i) => {
    const t = c[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    const m = t.match(/^图\s*(\d+)/);
    if (!m) add('error', 'fig.caption', c.index, `图注不以 图 N 开头: ${t.slice(0, 30)}`);
    else if (Number(m[1]) !== i + 1) add('warn', 'fig.caption', c.index, `图注编号不连续: 第 ${i + 1} 个是 图 ${m[1]}`);
    if (/。$/.test(t)) add('warn', 'fig.caption', c.index, `图注末尾有句号: ${t.slice(0, 30)}`);
  });
}

function checkHeadings(rules, p) {
  for (const m of p.masked.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const text = m[2].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    for (const w of rules.headings.question || []) if (text.includes(w)) { add('warn', 'heading.question', m.index, `${text}`); break; }
    for (const w of rules.headings.colloquial || []) if (text.includes(w)) { add('warn', 'heading.colloquial', m.index, `${text}`); break; }
  }
}

function proseOf(p, kind) {
  const src = p.plain;
  const out = new Array(src.length).fill(' ');
  const put = (a, b) => { for (let i = a; i < b && i < src.length; i++) out[i] = src[i]; };
  if (kind === 'html') {
    for (const m of p.masked.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
      const open = m.index + m[0].indexOf('>') + 1;
      put(open, open + m[1].length);
    }
  } else if (kind === 'md') {
    let off = 0;
    for (const line of src.split('\n')) {
      const isTable = /^\s*\|.*\|\s*$/.test(line);
      if (!isTable) put(off, off + line.length);
      off += line.length + 1;
    }
  } else {
    let off = 0;
    for (const line of src.split('\n')) {
      put(off, off + line.length);
      off += line.length + 1;
    }
  }
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') out[i] = '\n';
  return out.join('');
}

function checkSentences(rules, p, kind) {
  const th = rules.thresholds;
  const text = proseOf(p, kind);
  const re = /[^。！？\n]+[。！？]?/g;
  let m, overHard = 0, colonHits = 0;
  while ((m = re.exec(text))) {
    const s = m[0];
    const core = s.replace(/\s+/g, '');
    if (core.length > th.sentence_hard) overHard++;
    const colons = (s.match(/：/g) || []).length;
    if (colons > (th.colon_per_sentence_max || 1)) {
      if (colonHits < (th.detail_cap || 10)) add('warn', 'sentence.colon', m.index, s.trim().slice(0, 60));
      colonHits++;
    }
  }
  add('info', 'sentence.length', 0, `超 ${th.sentence_hard} 字的句子 ${overHard} 句（阈值仅兜底，主规则见 prompt_only）`);
  if (colonHits > (th.detail_cap || 10)) add('warn', 'sentence.colon', 0, `另有 ${colonHits - th.detail_cap} 句含多个冒号`);
}

// ---------------------------------------------------------------- 面向用户的记号（opaque_shorthand）
function checkOpaqueShorthand(rules, p, kind) {
  const config = rules.opaque_shorthand;
  if (!config || typeof config !== 'object') return;
  const text = proseOf(p, kind);
  const allowed = new Set(config.allowed_abbreviations || []);
  const min = config.abbrev_min_chars || 2;
  const max = config.abbrev_max_chars || 6;
  const longMin = config.long_abbrev_min_chars || 8;
  const isExplained = (token, offset) => {
    const after = text.slice(offset + token.length);
    return /^\s*[（(]/u.test(after) || /^\s*(?:即|指)/u.test(after);
  };
  // 短全大写缩写（JBA、WR）与长常量（WORKSPACE_...）。
  for (const m of text.matchAll(new RegExp(`\\b[A-Z]{${min},${max}}\\b`, 'g'))) {
    const token = m[0];
    if (allowed.has(token) || isExplained(token, m.index)) continue;
    add('warn', 'shorthand.abbrev', m.index, token, '全大写缩写首现需用一句普通话解释');
  }
  for (const m of text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)) {
    if (m[0].length < longMin || allowed.has(m[0]) || isExplained(m[0], m.index)) continue;
    add('warn', 'shorthand.abbrev', m.index, m[0], '全大写常量名不是普通名词');
  }
  for (const m of text.matchAll(new RegExp(`\\b[A-Z]{${longMin},}\\b`, 'g'))) {
    if (allowed.has(m[0]) || isExplained(m[0], m.index)) continue;
    add('warn', 'shorthand.abbrev', m.index, m[0], '全大写缩写首现需用一句普通话解释');
  }
  // 阶段代号。
  scanRegex(text, (config.stage_patterns || []).map(s => new RegExp(s, 'g')), 'warn', 'shorthand.stage', [0, text.length]);
  // 箭头与数学符号。
  const symbols = (config.symbols || []).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (symbols.length) scanRegex(text, [new RegExp(symbols.join('|'), 'g')], 'info', 'shorthand.symbol', [0, text.length]);
  // 行首方案编号。
  if (config.code_line) {
    let offset = 0;
    for (const line of text.split('\n')) {
      const match = new RegExp(config.code_line).exec(line);
      if (match) add('warn', 'shorthand.code_line', offset + match.index, match[0], '行首方案编号改为正常句子');
      offset += line.length + 1;
    }
  }
  // 连续两个缩写（如 JBA 的 WR）。
  const pair = /\b[A-Z]{2,6}\b(?:[ \t、/和与及,，的-]+[A-Z]{2,6}\b)/g;
  for (const m of text.matchAll(pair)) {
    const tokens = m[0].match(/\b[A-Z]{2,6}\b/g) || [];
    if (tokens.length === 2 && tokens.every(token => allowed.has(token))) continue;
    add('warn', 'shorthand.code_line', m.index, m[0], '连续两个缩写属于电报式写法');
  }
  // 单句出现三段以上路径。
  const minPaths = config.path_flood_min || 3;
  const sentence = /[^。！？\n]+[。！？]?/g;
  let s;
  while ((s = sentence.exec(text))) {
    const body = s[0];
    const paths = body.match(/\b(?:[A-Za-z]:[\\/])?[\w.-]+(?:[\\/][\w.-]+)+/g) || [];
    const segmentCount = paths.reduce((total, value) => total + value.split(/[\\/]/).filter(Boolean).length, 0);
    if (segmentCount >= minPaths) {
      add('info', 'shorthand.path_flood', s.index, body.trim().slice(0, 80), '单句出现三段以上路径，建议移到括号或附录');
    }
  }
}


// ---------------------------------------------------------------- md 检查
function checkMd(rules, p, raw) {
  const th = rules.thresholds;
  for (const m of raw.matchAll(/^(#{1,4})\s+(.+)$/gm)) {
    const text = m[2].trim();
    let hit = false;
    for (const w of rules.headings.question || []) if (text.includes(w)) { add('warn', 'heading.question', m.index, text); hit = true; break; }
    if (!hit) for (const w of rules.headings.colloquial || []) if (text.includes(w)) { add('warn', 'heading.colloquial', m.index, text); break; }
  }
  // 表格列数：表头行 + 紧随的分隔行
  const lines = raw.split(/\r?\n/);
  let off = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      const cols = line.split('|').slice(1, -1).length;
      if (cols > th.table_cols_max) add('warn', 'table.cols', off, `${cols} 列超过 ${th.table_cols_max}`);
    }
    off += line.length + 1;
  }
}

// ---------------------------------------------------------------- 主流程
let FILE_CUR = process.cwd();

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const rulesPath = opt('rules', path.join(here, 'rules.yaml'));
  if (!fs.existsSync(rulesPath)) { console.error(`找不到规则文件: ${rulesPath}`); process.exit(2); }
  let rules;
  try { rules = loadRules(rulesPath); } catch (e) { console.error(`规则解析失败: ${e.message}`); process.exit(2); }

  if (flag('check-rules')) {
    console.log(`rules v${rules.meta.version} 解析正常`);
    console.log(`  词表组: ${Object.keys(rules.groups).map((k) => `${k}(${rules.groups[k].length})`).join(' ')}`);
    console.log(`  色板: ${rules.spec.palette.length} 阶  ${rules.spec.palette.join(' ')}`);
    console.log(`  作用域: ${Object.keys(rules.scopes).join(' ') || '(无)'}  scope_groups: ${Object.keys(rules.scope_groups).join(' ')}`);
    console.log(`  prompt_only: ${(rules.prompt_only || []).length} 条  calibration: ${Object.keys(rules.calibration || {}).length} 条`);
    // Set the exit code instead of exiting now, so a long report is flushed
    // completely when stdout is a pipe.
    process.exitCode = 0;
    return;
  }
  if (!files.length) { console.error('用法: node lint-text.mjs <file...> [--rules rules.yaml] [--json] [--check-rules]'); process.exit(2); }

  const results = [];
  for (const f of files) {
    hits.length = 0;
    FILE_CUR = path.resolve(f);
    const raw = fs.readFileSync(FILE_CUR, 'utf8');
    let kind = 'text';
    if (/\.html?$/i.test(f)) kind = 'html';
    else if (/\.(md|markdown)$/i.test(f)) kind = 'md';
    const p = prepare(raw, kind);
    const wins = kind === 'html' ? scopeWindows(rules, p, raw) : {};

    // 词表：按分组 × 作用域
    for (const [group, words] of Object.entries(rules.groups)) {
      if (group === 'transition_ok') continue;
      const sev = group === 'spoken' || group === 'framework' ? 'warn' : 'error';
      for (const win of windowsFor(group, rules, wins)) {
        scanWords(p.plain, words, group, sev, `word.${group}`, [win[0], win[1] === Infinity ? p.plain.length : win[1]], p.starts);
      }
    }
    // 句式
    const par = (rules.patterns.parallel || []).map((s) => new RegExp(s, 'g'));
    scanRegex(p.plain, par, 'error', 'pattern.parallel', [0, p.plain.length]);
    for (const m of p.plain.matchAll(new RegExp(rules.patterns.dash || '——', 'g'))) add('error', 'pattern.dash', m.index, m[0]);
    scanRegex(p.plain, (rules.patterns.meta || []).map((s) => new RegExp(s, 'g')), 'error', 'pattern.meta', [0, p.plain.length]);
    if (rules.patterns.self_defense) scanRegex(p.plain, [new RegExp(rules.patterns.self_defense, 'g')], 'warn', 'pattern.self_defense', [0, p.plain.length]);
    // 本地路径
    scanRegex(p.plain, [RE_LOCAL_PATH], 'error', 'pattern.local_path', [0, p.plain.length]);
    // 结构性
    if (kind === 'html') { checkSpec(rules, raw, p); checkHeadings(rules, p); }
    else if (kind === 'md') checkMd(rules, p, raw);
    // 句长与冒号（两模式都查）
    checkSentences(rules, p, kind);
    checkOpaqueShorthand(rules, p, kind);

    // 去重
    const seen = new Set();
    const dedup = [];
    for (const h of hits) {
      const k = `${h.check}|${h.off}|${h.excerpt}`;
      if (seen.has(k)) continue;
      seen.add(k);
      dedup.push(h);
    }
    dedup.sort((a, b) => a.off - b.off);
    const out = dedup.map((h) => ({
      line: lineOf(p.starts, h.off),
      severity: h.sev,
      check: h.check,
      message: h.extra ? `${h.excerpt} — ${h.extra}` : h.excerpt,
    }));
    const counts = { error: 0, warn: 0, info: 0 };
    for (const h of out) counts[h.severity]++;
    results.push({ file: f, type: kind, counts, hits: flag('no-info') ? out.filter((h) => h.severity !== 'info') : out });
  }

  const totalErr = results.reduce((n, r) => n + r.counts.error, 0);
  if (flag('json')) {
    console.log(JSON.stringify({ version: VERSION, rules: rulesPath, promptOnly: rules.prompt_only || [], results, totalErrors: totalErr }, null, 2));
  } else {
    console.log(`lint-text v${VERSION}  rules=${rulesPath}`);
    for (const r of results) {
      console.log(`\n${r.file}  [${r.type}]  error=${r.counts.error} warn=${r.counts.warn} info=${r.counts.info}`);
      const cap = rules.thresholds.detail_cap || 10;
      const shown = r.hits.filter((h) => h.severity !== 'info');
      for (const h of shown.slice(0, 60)) {
        console.log(`  ${h.severity === 'error' ? 'E' : 'W'} ${String(h.line).padStart(5)}  ${h.check.padEnd(20)} ${h.message}`);
      }
      if (shown.length > 60) console.log(`  … 另有 ${shown.length - 60} 条（详情用 --json）`);
      for (const h of r.hits.filter((x) => x.severity === 'info')) console.log(`  i         ${h.check.padEnd(20)} ${h.message}`);
    }
    console.log(`\n合计 error=${totalErr}，${totalErr ? '不通过' : '通过'}`);
  }
  // Let the event loop flush stdout; an immediate exit truncates large reports
  // on a pipe and makes the JSON incomplete.
  process.exitCode = totalErr ? 1 : 0;
}

main();
