import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// #4030b：交付集里放过一条本机私有路径（`/home/<user>/.cache/.../chrome`）。
// 在写它的那台机器上能跑，在别人的干净检出里只会得到「找不到浏览器」，
// 而那条错误看着像脚本坏了 —— support/find-chrome.mjs 的注释里记着同一个教训。
//
// 所以：交付的**回执**里不许出现绝对的用户目录。判据不是「这次扫干净了」，
// 而是「以后再写进去就红」。
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence');

// Anything that is a home directory on a real machine.
const PRIVATE = [
  /\/home\/[A-Za-z0-9._-]+\//,
  /\/Users\/[A-Za-z0-9._-]+\//,
  /[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+\\/,
];

function receipts() {
  if (!existsSync(EVIDENCE)) return [];
  const out = [];
  for (const name of readdirSync(EVIDENCE)) {
    if (!name.startsWith('receipt-')) continue;
    const dir = path.join(EVIDENCE, name);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (f.endsWith('.json') || f.endsWith('.md') || f.endsWith('.txt')) out.push(path.join(dir, f));
    }
  }
  return out;
}

test('交付回执里没有本机用户目录（干净检出的人要能照着重跑）', () => {
  const files = receipts();
  assert.ok(files.length > 0, '没有找到任何回执 —— 这条判据就什么也没咬住');
  const bad = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const re of PRIVATE) if (re.test(text)) bad.push(`${path.relative(ROOT, f)} 命中 ${re}`);
  }
  assert.deepEqual(bad, [], '这些回执带着私有路径，别人照着重跑会得到“找不到文件”');
});

test('牙：私有路径写法必须被认出来', () => {
  // 负对照：判据本身要能咬住它要咬的东西。
  const samples = ['/home/someone/.cache/puppeteer/chrome/linux/chrome',
    '/Users/someone/Library/Caches/chrome'];
  for (const s of samples) {
    assert.ok(PRIVATE.some(re => re.test(s)), `判据认不出这条私有路径：${s}`);
  }
  assert.equal(PRIVATE.some(re => re.test('node support/slice-touch/replay.mjs --out /tmp/x')), false,
    '把普通相对路径/临时路径误判成私有路径了');
});
