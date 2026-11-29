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

const body = '资料\n\n[ REF-1 ]: https://example.test/\n\n[稍后添加][ref-2]\n';
const edit = md.noteSyntax.referenceEdit(body, 0, 2, '"D:\\资料库\\竞赛 #100% (2026)\\"', '竞赛 [资料]', true);
const target = 'file:///D:/%E8%B5%84%E6%96%99%E5%BA%93/%E7%AB%9E%E8%B5%9B%20%23100%25%20%282026%29/';
assert.equal(edit.link, '[竞赛 \\[资料\\]][ref-3]');
assert.equal(edit.definition, '\n[ref-3]: ' + target + '\n');
const document = edit.link + body.slice(2) + edit.definition + '\n[另一处][ref-3]';
assert.equal(md.noteSyntax.scan(document).references.get('ref-3').target, target);
assert.equal(render(document).split('data-href="' + target + '"').length - 1, 2);
assert(!render(document).includes('[ref-3]:'), 'reading hides the definition');
assert.equal(md.noteSyntax.scan('[path]: <D:\\(2026)\\资料 #100%>\n').references.get('path').target,
  'file:///D:/%282026%29/%E8%B5%84%E6%96%99%20%23100%25');
for (const [address, target] of [
  ['file:///D:/literal%2520/E%23%20F', 'file:///D:/literal%2520/E%23%20F'],
  ['D:\\', 'file:///D:/'],
  ['https://example.test/a(b', '<https://example.test/a(b>'],
  ['#重要 步骤', '#%E9%87%8D%E8%A6%81%20%E6%AD%A5%E9%AA%A4'],
  ['../笔记 A.md#标题', '../%E7%AC%94%E8%AE%B0%20A.md#%E6%A0%87%E9%A2%98'],
]) assert.equal(md.noteSyntax.referenceEdit('', 0, 0, address, '', true).definition, '\n\n[ref-1]: ' + target + '\n');
assert.equal(md.noteSyntax.referenceEdit('', 0, 0, '#标题', '', false).error, 'address');
for (const address of ['file://server/share/', '\\\\server\\share', 'file:///C:/%ZZ', 'javascript:alert(1)', '/absolute.md']) {
  assert.equal(md.noteSyntax.referenceEdit('', 0, 0, address, '', true).error, 'address');
}
for (const ending of ['~~~md\ncode', '<!--\ncomment', '$$\nformula', '\\[\nformula']) {
  assert.equal(md.noteSyntax.referenceEdit('正文\n\n' + ending, 0, 2, 'https://example.test/', '', true).error, 'definition');
}
console.log('note file links syntax regression: ok');
