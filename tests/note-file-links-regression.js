'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const sandbox = { window: {}, URL };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/markdown.js'), 'utf8'), sandbox);
const md = sandbox.window.MarkdownMini;
const urls = ['file:///C:/中文目录/示例文档.html', 'file:///C:/中文%20空格/guide%23%25%28v1%29.pdf',
  'file://localhost/D:/docs/guide.docx', 'FILE:///D:/docs/picture.png', 'file:///D:/docs/guide(v1).html'];
const tokens = source => md.noteSyntax.inline(source, md.noteSyntax.scan(source)).filter(t => /^(?:auto)?link$/.test(t.kind));
const render = source => md.renderResult(source, { noteSyntax: true, noteBlocks: true, noteTags: true, localImages: true }).html;
for (const url of urls) {
  for (const source of [url, '<' + url + '>', '[说明](' + url + ')', '[说明](<' + url + '>)', '[说明][ref]\n\n[ref]: ' + url]) {
    assert.equal(tokens(source)[0]?.target, url, source);
    assert(render(source).includes('data-href="' + url + '"'), source);
  }
  for (const source of ['`' + url + '`', '```md\n' + url + '\n```', '<!--\n' + url + '\n-->',
    '%%\n' + url + '\n%%', '$' + url + '$', '$$\n' + url + '\n$$', '\\[\n' + url + '\n\\]',
    '---\nlink: ' + url + '\n---', '![](' + url + ')']) {
    assert(!render(source).includes('data-href='), source);
  }
}
const spaced = 'file:///C:/中文 目录/guide (v1).html';
assert.equal(tokens('<' + spaced + '>')[0]?.target, spaced);
assert.equal(tokens('[标题](<' + spaced + '>)')[0]?.target, spaced);
assert.equal(tokens('(file:///C:/guide.html)。')[0]?.target, 'file:///C:/guide.html');
const literalTitle = '[标题 \\[重点\\] \\*星号\\* \\`代码\\`](file:///C:/guide.html)';
assert(render(literalTitle).includes('>标题 [重点] *星号* `代码`</a>'), 'clipboard title escapes remain visible literal text');
for (const url of ['file://server/share/test.html', 'file:///relative.html', 'file:///C:/bad\u0000.html', 'javascript:alert(1)', 'data:text/html,test']) {
  assert.equal(tokens('[说明](' + url + ')').length, 0, url);
}
for (const source of ['https://example.test/a', 'www.example.test', 'test@example.test', '[本地](other.md)']) assert(tokens(source).length);
assert.equal(md.pastedLinkMarkdown(urls[0], ''), urls[0], 'a plain URL is never rewritten');

const edit = md.noteSyntax.linkEdit('参见资料。', 2, 4, '"D:\\资料库\\竞赛 #100% (2026)\\"', '竞赛 [资料]', true);
const target = 'file:///D:/资料库/竞赛%20%23100%25%20%282026%29/';
assert.equal(edit.link, '[竞赛 \\[资料\\]](' + target + ')');
assert.equal(tokens(edit.link)[0]?.target, target);
assert(render('参见' + edit.link + '。').includes('>竞赛 [资料]</a>。'));
assert.equal(md.noteSyntax.scan('[path]: <D:\\(2026)\\资料 #100%>\n').references.get('path').target,
  'file:///D:/%282026%29/%E8%B5%84%E6%96%99%20%23100%25');
for (const [address, label, target, markdownTarget = target] of [
  ['file:///D:/literal%2520/%E8%B5%84%E6%96%99%23%20A', '资料# A', 'file:///D:/literal%2520/资料%23%20A'],
  ['D:\\学习资料\\四级资料', '四级资料', 'file:///D:/学习资料/四级资料'],
  ['D:\\', 'D:', 'file:///D:/'],
  ['https://example.test/a(b?q=right)', 'example.test', 'https://example.test/a(b?q=right)', 'https://example.test/a\\(b?q=right\\)'],
  ['#重要 步骤', '重要 步骤', '#重要%20步骤'],
  ['../笔记 A.md#标题', '标题', '../笔记%20A.md#标题'],
]) {
  const { link } = md.noteSyntax.linkEdit('', 0, 0, address, '', true);
  assert.equal(link, '[' + label + '](' + markdownTarget + ')');
  assert.equal(tokens(link)[0]?.target, target);
}
assert.equal(md.noteSyntax.linkEdit('', 0, 0, '#标题', '', false).error, 'address');
for (const address of ['file://server/share/', '\\\\server\\share', 'file:///C:/%ZZ', 'javascript:alert(1)', '/absolute.md']) {
  assert.equal(md.noteSyntax.linkEdit('', 0, 0, address, '', true).error, 'address');
}
assert.equal(md.noteSyntax.linkEdit('正文', 0, 2, 'https://example.test/', '标题\n说明', true).error, 'selection');
assert.equal(md.noteSyntax.linkEdit('!正文', 1, 3, 'https://example.test/', '标题', true).error, 'selection');
assert.equal(md.noteSyntax.linkEdit('\\正文', 1, 3, 'https://example.test/', '标题', true).error, 'selection');
console.log('note file links syntax regression: ok');
