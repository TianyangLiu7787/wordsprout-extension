import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法：node tools/check-commit-message.mjs <提交说明文件>');
  process.exit(1);
}
const subject = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
const conventional = /^(feat|fix|docs|style|refactor|perf|test|chore|build|ci|revert)(\([a-z0-9][a-z0-9/-]*\))?!?: \S(?:.*\S)?$/u;
if (!subject.startsWith('Merge ') && (!conventional.test(subject) || [...subject].length > 72)) {
  console.error('提交说明请使用 type(scope): 简短中文说明，首行不超过 72 个字符。');
  console.error('例如：fix(highlight): 将删除高亮按钮文字改为黑色');
  process.exit(1);
}
