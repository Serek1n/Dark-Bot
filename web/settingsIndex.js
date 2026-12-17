// What the panel's search finds besides the pages themselves: every card heading, field label and switch of every page,
// read once from the page templates. A result opens the page at that setting (#find=… — ui-nav.js scrolls to it and lights it).
const fs = require('fs');
const path = require('path');

const VIEWS = path.join(__dirname, 'views', 'dashboard');
let cache = null;

const clean = (s) => String(s)
  .replace(/<%[\s\S]*?%>/g, ' ') // template code is not text
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

function pageEntries(file, own) {
  let src = own !== undefined ? own.src : fs.readFileSync(path.join(VIEWS, file), 'utf8');
  // parts of a page that live in a partial (the message builder of "Вебхуки")
  for (const m of src.matchAll(/include\('\.\.\/partials\/(msg-builder|level-roles-cards)'/g)) src += fs.readFileSync(path.join(VIEWS, '..', 'partials', m[1] + '.ejs'), 'utf8');
  const page = own !== undefined ? own.page : file.replace(/\.ejs$/, '');
  const title = own !== undefined ? own.title : clean((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(src) || [])[1] || '');
  const seen = new Set(); const out = [];
  const add = (text, kind) => {
    const t = clean(text).replace(/[:：]\s*$/, '');
    if (t.length < 3 || t.length > 90 || !/[A-Za-zА-Яа-яЁё]/.test(t) || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase()); out.push({ page, text: t, kind });
  };
  for (const m of src.matchAll(/<h2[^>]*>([\s\S]*?)(?:<span class="sub"|<\/h2>)/g)) add(m[1], 'card');
  for (const m of src.matchAll(/<span class="rule-text">\s*<b>([\s\S]*?)<\/b>/g)) add(m[1], 'switch');
  // template code inside the opening tag (for="x<%= id %>") has its own '>', so it is skipped as a whole
  for (const m of src.matchAll(/<label(?![^>]*class="(?:rule|msg-radio|msg-check|checkbox-row)")(?:<%[\s\S]*?%>|[^>])*>([\s\S]*?)<\/label>/g)) {
    const text = m[1].split(/<(?:input|select|textarea|span class="muted")/)[0];
    add(text, 'field');
  }
  return { page, title: title || (page === 'overview' ? 'Обзор' : page), entries: out };
}

/**
 * One template may hold several tabs of a module (`<% if (tab === 'leveling-notify') { %>`): each tab is a page of its own
 * in the search, so a result opens the tab that has the setting.
 */
function tabPages(file) {
  const src = fs.readFileSync(path.join(VIEWS, file), 'utf8');
  const parts = src.split(/<% if \(tab === '([\w-]+)'\) \{ %>/);
  if (parts.length < 3) return [pageEntries(file)];
  const { PAGE_LABELS, moduleOfPage } = require('./modules');
  const out = [];
  for (let i = 1; i < parts.length; i += 2) {
    const page = parts[i];
    const mod = moduleOfPage(page);
    out.push(pageEntries(file, { src: parts[i + 1], page, title: (mod ? mod.title + ': ' : '') + (PAGE_LABELS[page] || page) }));
  }
  return out;
}

/** [{ page, title, entries: [{ page, text, kind }] }] for every panel page; built once. */
function settingsIndex() {
  if (cache) return cache;
  cache = fs.readdirSync(VIEWS).filter((f) => f.endsWith('.ejs')).sort().flatMap(tabPages);
  return cache;
}

module.exports = { settingsIndex, _clean: clean };
