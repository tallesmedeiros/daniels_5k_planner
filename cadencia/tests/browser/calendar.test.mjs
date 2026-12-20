import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { bootstrapAdmin, migrate } from '../../server/database.mjs';
import { createMemoryPool } from '../memory-database.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

async function fixture(t, mobile = false) {
  const pool = createMemoryPool();
  const server = createServer();
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await pool.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const password = 'Senha-ficticia-calendario-portal--1';
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-calendario@example.test', ADMIN_NAME: 'Treinador do calendário', ADMIN_PASSWORD: password });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  async function newPage() {
    const page = await browser.newPage(mobile ? { hasTouch:true, isMobile:true, viewport:{width:390,height:844} } : { viewport:{width:1660,height:1180} });
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => pageErrors.push(error.message));
    return page;
  }
  async function call(page, path, method, data, csrf) {
    const response = await page.request.fetch(origin + path, {
      method, data, headers: { Origin: origin, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    });
    const body = await response.json();
    assert.ok(response.ok(), `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  }
  const coachPage = await newPage();
  const athletePage = await newPage();
  const coach = await call(coachPage, '/api/auth/login', 'POST', { email: config.adminEmail, password });
  const athlete = await call(athletePage, '/api/auth/register', 'POST', { email: 'atleta-calendario@example.test', name: 'Atleta do calendário', password, role: 'athlete' });
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const { code } = await call(coachPage, '/api/connections/codes', 'POST', { email: athlete.user.email, name: athlete.user.name }, coach.csrfToken);
  const linked = await call(athletePage, '/api/connections/redeem', 'POST', { code }, athlete.csrfToken);
  await call(athletePage, '/api/profile', 'PUT', {
    availability: { run:[1,2,5,7], bike:[1,2,3], strength:[1,4], swim:[1] },
  }, linked.csrfToken);
  const page = coachPage;
  const post = (path, data) => call(page, path, 'POST', data, coach.csrfToken);
  await post('/api/athletes/'+athlete.user.id+'/assessments', {
    metric:'CSS', method:'manual', value:105, assessedAt:'2025-12-01', notes:'Teste de piscina',
  });
  function slot(id, day, sport='run', order) {
    return {
      id, day, sport, classification:'E', time:order===2?'07:35':'07:00',
      ...(order ? {combination:{id:'dupla',name:'Bike e corrida',order,transitionMinutes:order===1?0:5}} : {}),
      custom:{name:'Teste '+id,sport,classification:'E',notes:'Notas',blocks:[
        {stage:'main',kind:'continuous',work:{value:30,unit:'min'},prescription:'rpe',intensity:{rpe:3}},
      ]},
    };
  }
  const document = {
    schema:1,name:'Calendário QA',athlete:athlete.user.name,start:'2026-12-07',totalWeeks:2,frequency:3,
    mesocycles:[{id:'base',phase:'Base',weeks:2}],weekPhases:{},completed:false,
    schedule:{
      1:[slot('leve',1),slot('bike',2,'bike',1),slot('run',2,'run',2),slot('longo',5),slot('ritmo',7)],
      2:[slot('leve2',1),slot('bike2',3,'bike'),slot('longo2',7)],
    },
  };
  const {plan} = await post('/api/plans',{athleteId:athlete.user.id,document});
  const url = '/api/plans/'+plan.id;
  const publish = version => post(url+'/publish',{version});
  await publish(plan.version);
  const card = id => page.locator('[data-action="select-session"][data-id="'+id+'"]');
  const day = (w,d) => page.locator(':is(.day-row,.month-cell)[data-calendar-week="'+w+'"][data-calendar-day="'+d+'"]');
  const mode = m => page.locator('[data-action="calendar-mode"][data-mode="'+m+'"]');
  const button = name => page.getByRole('button',{name,exact:true});
  const read = async (actor=page) => (await call(actor,url,'GET')).plan;
  const save = async () => {
    await button('Salvar rascunho').click();
    await page.getByText('Rascunho salvo no servidor.',{exact:true}).waitFor();
    return read();
  };
  await page.goto(origin);
  await page.locator('[data-action="open-plan"][data-id="'+plan.id+'"]').click();
  await card('leve').waitFor();
  t.after(()=>assert.deepEqual(pageErrors,[]));
  return {origin,page,athletePage,card,day,mode,button,read,save,publish};
}

test('o treinador edita, arrasta e copia na semana e no mês antes de republicar',async t=>{
  const {page,athletePage,card,day,mode,button,read,save,publish}=await fixture(t);
  async function edit(id,name,view) {
    await card(id).click();
    const field=page.locator('#session-form [name="name"]');
    await field.fill(name);
    await button('Aplicar ao calendário').click();
    await field.waitFor({state:'hidden'});
    assert.equal(await mode(view).getAttribute('aria-pressed'),'true');
  }
  async function move(id,w,d){
    await card(id).dragTo(day(w,d),{targetPosition:{x:12,y:12}});
    await day(w,d).locator('[data-action="select-session"][data-id="'+id+'"]').waitFor();
  }
  async function copy(id,w,d){
    await card(id).click({button:'right'});
    await page.getByRole('menuitem',{name:'Copiar sessão'}).click();
    await day(w,d).click({button:'right',position:{x:12,y:12}});
    await page.getByRole('menuitem',{name:'Colar sessão neste dia'}).click();
    const copyId=await day(w,d).locator('[data-action="select-session"]').getAttribute('data-id');
    assert.notEqual(copyId,id);
    return copyId;
  }
  await edit('leve','Corrida semanal','week');
  await move('leve',1,3);
  const first=await copy('leve',1,4);
  await edit(first,'Cópia semanal','week');
  await mode('month').click();
  await edit('longo','Corrida mensal','month');
  await move('longo',2,4);
  const second=await copy('longo',2,5);
  await edit(second,'Cópia mensal','month');
  await move('bike',2,6);
  const draft=await save();
  const find=(plan,w,id)=>plan.document.schedule[w].find(s=>s.id===id);
  for (const [w,id,d,name] of [
    [1,'leve',3,'Corrida semanal'],[1,first,4,'Cópia semanal'],
    [2,'longo',4,'Corrida mensal'],[2,second,5,'Cópia mensal'],
    [2,'bike',6,'Teste bike'],[2,'run',6,'Teste run'],
  ]) {
    const session=find(draft,w,id);
    assert.equal(session.day,d);
    assert.equal(session.custom.name,name);
  }
  assert.equal(find(draft,2,'run').combination.transitionMinutes,5);
  assert.equal(find(draft,2,'bike').combination.id,find(draft,2,'run').combination.id);
  assert.equal(find(await read(athletePage),1,'leve').day,1);
  await publish(draft.version);
  assert.deepEqual((await read(athletePage)).document.schedule,draft.document.schedule);
});

test('agenda por toque sem rolagem lateral, quatro modalidades, piscina, CSS e colagem',async t=>{
  const {origin,page,athletePage,day,card,mode,button,read,save,publish}=await fixture(t,true);
  const first=day(1,1);
  const checkWidth=async selector=>assert.ok(await page.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1),selector);
  const availability=async()=>assert.deepEqual(await first.locator('[data-availability-sport]').evaluateAll(nodes=>nodes.map(el=>el.dataset.availabilitySport)),['run','bike','swim','strength']);
  await availability();
  await checkWidth('html');
  const field=name=>page.locator('#session-form [name="'+name+'"]');
  for(const sport of ['bike','strength','swim']){
    if(sport==='swim'){
      await mode('month').tap();
      await availability();
      await checkWidth('.month-panel');
      await checkWidth('html');
    }
    await first.locator('[data-action="add-day"],[data-action="month-add"]').tap();
    await page.locator('[data-action="create-sport-session"][data-sport="'+sport+'"]').tap();
    await field('name').fill('Nova '+sport);
    if(sport==='swim'){
      await field('poolLengthMeters').selectOption('50');
      await field('blocks.1.stroke').selectOption('crawl');
      await field('blocks.1.kind').selectOption('interval');
      await field('blocks.1.work.value').fill('100');
      await field('blocks.1.reps').fill('4');
      await field('blocks.1.recovery.unit').selectOption('s');
      await field('blocks.1.recovery.value').fill('20');
      await page.locator('[data-use-css="1"]').tap();
      assert.equal(await field('blocks.1.intensity.paceFast').inputValue(),'1:45');
      await checkWidth('#dialog');
    }
    await button('Escolher dia').tap();
    await page.locator('[data-pick-day="1"]').tap();
    await page.locator('#dialog').waitFor({state:'hidden'});
  }
  const cards=first.locator('[data-action="select-session"]');
  assert.equal(await cards.count(),4);
  const id=await cards.filter({hasText:'Nova swim'}).getAttribute('data-id');
  await page.locator('[data-calendar-menu="session"][data-calendar-session="'+id+'"]').tap();
  await page.getByRole('menuitem',{name:'Copiar sessão'}).tap();
  await day(1,4).locator('[data-calendar-menu="day"]').tap();
  await page.evaluate(()=>window.dispatchEvent(new Event('resize')));
  await page.getByRole('menuitem',{name:'Colar sessão neste dia'}).tap();
  await day(1,4).locator('[data-action="select-session"]').waitFor();
  await page.locator('[data-calendar-menu="session"][data-calendar-session="bike"]').tap();
  await page.getByRole('menuitem',{name:'Mover para outra data'}).tap();
  await page.locator('#calendar-move [name="destination"]').fill('2026-12-18');
  await button('Mover no rascunho').tap();
  await day(2,5).locator('[data-id="bike"]').waitFor();
  assert.equal(await day(2,5).locator('[data-action="select-session"]').count(),2);
  const draft=await save();
  const slots=draft.document.schedule[1];
  assert.deepEqual(slots.filter(s=>s.day===1).map(s=>s.sport).sort(),['bike','run','strength','swim']);
  const swim=slots.find(s=>s.id===id),copy=slots.find(s=>s.day===4);
  assert.notEqual(swim.id,copy.id);
  assert.deepEqual(swim.custom,copy.custom);
  assert.equal(swim.custom.poolLengthMeters,50);
  assert.equal(swim.custom.blocks[1].stroke,'crawl');
  assert.equal(swim.custom.blocks[1].recovery.value,20/60);
  await publish(draft.version);
  assert.deepEqual((await read(athletePage)).document.schedule,draft.document.schedule);
  await athletePage.goto(origin);
  await athletePage.locator('[data-action="open-plan"][data-id="'+draft.id+'"]').tap();
  // O atleta abre o plano na semana de hoje; a sessão conferida está na semana 1.
  await athletePage.locator('[data-action="select-week"][data-week="1"]').tap();
  await athletePage.locator('[data-action="select-session"][data-id="'+id+'"]').tap();
  const details=athletePage.locator('#dialog');
  await details.waitFor();
  assert.match(await details.innerText(),/Piscina de 50 m/);
  assert.match(await details.innerText(),/Crawl/);
  assert.match(await details.innerText(),/1:45–1:45 min\/100 m/);
  assert.equal(await athletePage.locator('#session-form,[data-calendar-menu]').count(),0);
  await card(id).tap();
  assert.equal(await field('poolLengthMeters').inputValue(),'50');
  assert.equal(await field('blocks.1.recovery.unit').inputValue(),'s');
});
