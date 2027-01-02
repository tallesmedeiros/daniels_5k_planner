import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { installPrivacyPage, renderMarkdown, PRIVACY_PATH } from '../server/privacy-page.mjs';

test('renderMarkdown: subconjunto pequeno, sempre escapado', () => {
  const html = renderMarkdown('# Título\n\nTexto **forte** e `código`.\n\n- um\n- dois <b>\n\n| A | B |\n|---|---|\n| x | y |\n\nContato: nome@exemplo.test.\n[link](https://exemplo.test) [x](javascript:alert(1))');
  assert.match(html, /<h1>Título<\/h1>/);
  assert.match(html, /<strong>forte<\/strong> e <code>código<\/code>/);
  assert.match(html, /<ul><li>um<\/li><li>dois &lt;b&gt;<\/li><\/ul>/);
  assert.match(html, /<th scope="col">A<\/th>.*<td>y<\/td>/s);
  assert.match(html, /<a href="mailto:nome@exemplo.test">nome@exemplo.test<\/a>\./);
  assert.match(html, /<a href="https:\/\/exemplo.test">link<\/a>/);
  assert.doesNotMatch(html, /href="javascript/);
});

test('política de privacidade: pública em /privacidade, com controlador e contato', async () => {
  const app = express();
  installPrivacyPage(app);
  const page = await request(app).get(PRIVACY_PATH);
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.text, /<h1>Política de privacidade do Cadencia<\/h1>/);
  assert.match(page.text, /Talles Henrique de Medeiros/);
  assert.match(page.text, /href="mailto:talles\.medeiros@gmail\.com"/);
  for (const topic of ['intervals.icu', 'Strava', 'Anthropic', 'Seus direitos', 'Transferência internacional', 'Por quanto tempo guardamos'])
    assert.ok(page.text.includes(topic), topic);
  // The Docker image ships the policy so the page works in production.
  assert.match(readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8'), /COPY .*docs\/PRIVACIDADE\.md/);
  assert.match(readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8'), /^!docs\/PRIVACIDADE\.md$/m);
});
