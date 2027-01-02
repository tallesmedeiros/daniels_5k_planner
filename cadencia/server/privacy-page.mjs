import { readFile } from 'node:fs/promises';

/**
 * Public privacy policy at /privacidade. The single source is
 * docs/PRIVACIDADE.md (also readable on GitHub); it is rendered here with a
 * deliberately small Markdown subset: headings, paragraphs, lists, tables,
 * **bold**, `code` and [links](https://…). Everything is escaped first.
 */
export const PRIVACY_PATH = '/privacidade';
const SOURCE = new URL('../docs/PRIVACIDADE.md', import.meta.url);

const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function inline(text) {
  return escape(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|[\s(>])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?=[\s).,;<]|$)/g, '$1<a href="mailto:$2">$2</a>');
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());

export function renderMarkdown(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let paragraph = [], list = null;
  const flush = () => {
    if (paragraph.length) html.push(`<p>${inline(paragraph.join(' '))}</p>`);
    if (list) html.push(`<ul>${list.map(item => `<li>${inline(item)}</li>`).join('')}</ul>`);
    paragraph = []; list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) { flush(); html.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); continue; }
    if (/^\s*-\s+/.test(line)) { if (paragraph.length) flush(); (list ||= []).push(line.replace(/^\s*-\s+/, '')); continue; }
    if (/^\|.*\|\s*$/.test(line) && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      flush();
      const head = cells(line); i += 2;
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      i--;
      html.push(`<table><thead><tr>${head.map(c => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (list) flush();
    paragraph.push(line.trim());
  }
  flush();
  return html.join('\n');
}

const STYLE = `body{margin:0;background:#f6f4ef;color:#1f2a27;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:40px 22px 64px}h1{font-size:30px;line-height:1.2;margin:0 0 8px}h2{font-size:21px;margin:34px 0 8px}
h3{font-size:17px;margin:24px 0 6px}a{color:#1f6b52}table{border-collapse:collapse;width:100%;font-size:15px;margin:12px 0}
th,td{border:1px solid #dcd6ca;padding:8px 10px;text-align:left;vertical-align:top}th{background:#ece7dc}code{background:#ece7dc;padding:1px 4px;border-radius:4px}
.back{display:inline-block;margin-bottom:24px;font-size:14px}`;

export function installPrivacyPage(app, { readSource = () => readFile(SOURCE, 'utf8') } = {}) {
  let cached = null;
  app.get(PRIVACY_PATH, async (_req, res, next) => {
    try {
      cached ??= `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Política de privacidade · Cadencia</title><style>${STYLE}</style></head><body><main><a class="back" href="/">← Voltar ao Cadencia</a>
${renderMarkdown(await readSource())}</main></body></html>`;
      res.setHeader('Cache-Control', 'no-cache');
      res.type('html').send(cached);
    } catch (error) { next(error); }
  });
}
