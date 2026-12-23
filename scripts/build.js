#!/usr/bin/env node
// npm run build — everything the panel otherwise builds on the fly, built once now, so a broken part fails here and not
// on the first visitor: the stylesheet (web/styles/NN-*.css → /css/style.css), every EJS template in Russian and in
// English (the English copies are made by web/i18n.js), and the English versions of the browser scripts.
// Nothing is written into the repository; the English templates go to the system temp folder, as at run time.
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');

const ROOT = path.join(__dirname, '..');
const problems = [];
const walk = (dir, ext, out = []) => {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, ext, out); else if (f.endsWith(ext)) out.push(p);
  }
  return out;
};
const compileAll = (dir, translate = (text) => text) => {
  const files = walk(dir, '.ejs');
  for (const f of files) {
    try { ejs.compile(translate(fs.readFileSync(f, 'utf8')), { filename: f }); } catch (e) { problems.push(`${path.relative(ROOT, f)}: ${e.message.split('\n')[0]}`); }
  }
  return files.length;
};

const css = require(path.join(ROOT, 'web', 'styles')).stylesheet();
console.log(`stylesheet: ${require(path.join(ROOT, 'web', 'styles')).parts().length} parts, ${Math.round(css.min.length / 1024)} KB minified`);

const ru = compileAll(path.join(ROOT, 'web', 'views'));
console.log(`templates (ru): ${ru}`);

const i18n = require(path.join(ROOT, 'web', 'i18n'));
const en = compileAll(path.join(ROOT, 'web', 'views'), i18n.translateTemplate);
console.log(`templates (en): ${en}`);

const js = walk(path.join(ROOT, 'web', 'public', 'js'), '.js');
for (const f of js) {
  try { new Function(i18n.translateJs(fs.readFileSync(f, 'utf8'))); } catch (e) { problems.push(`${path.relative(ROOT, f)} (en): ${e.message}`); }
}
console.log(`browser scripts (en): ${js.length}`);

if (problems.length) { console.error(`\n${problems.length} problem(s):\n` + problems.join('\n')); process.exit(1); }
console.log('build OK');
