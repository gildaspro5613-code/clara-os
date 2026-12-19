import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, X509Certificate } from 'node:crypto';
import { chromium } from 'playwright';
import { revealContextSelection, revealBusinessContext } from './helpers/native-ui-disclosures.mjs';

const origin = process.env.DOCUMENTS_E2E_ORIGIN;
if (origin !== 'https://127.0.0.1:3060' || !/^native_browser_[a-f0-9]{32}$/.test(process.env.NATIVE_TEST_DATABASE ?? '')) {
  throw Error('Dedicated synthetic instance required');
}

test('mission creation, lost acknowledgement, selection and session isolation', async () => {
  const pin = createHash('sha256').update(new X509Certificate(readFileSync('/tmp/native-runtime-cert.pem')).publicKey.export({type:'spki',format:'der'})).digest('base64');
  const browser = await chromium.launch({headless:true,args:['--no-sandbox','--ignore-certificate-errors-spki-list='+pin]});
  try {
    const context = await browser.newContext({ignoreHTTPSErrors:true});
    await context.addCookies([
      {name:'clara_auth_session',value:'E'.repeat(43),url:origin},
      {name:'NEXT_LOCALE',value:'fr',url:origin},
    ]);
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin+'/clara');
    await revealContextSelection(page);
    const panel = page.getByRole('region',{name:'Contexte canonique privé',exact:true});
    await panel.locator('select').nth(0).selectOption('w');
    await panel.locator('select').nth(1).selectOption('c1');
    await panel.locator('select').nth(2).selectOption('p1');
    await Promise.all([page.waitForEvent('load'),panel.getByRole('button',{name:'Créer un nouveau fil',exact:true}).click()]);
    await page.goto(origin+'/missions');
    const title = page.getByLabel('Titre de la mission',{exact:true});
    const objective = page.getByLabel('Objectif de la mission',{exact:true});
    const create = page.getByRole('button',{name:'Créer la mission',exact:true});
    await title.fill('Mission fictive de navigation');
    await objective.fill('Vérifier la sélection dans la recette isolée');
    let committedId;
    await page.route('**/api/native/runtime',async route => {
      const req=route.request();
      if(req.method()!=='POST' || req.postDataJSON()?.action!=='createMission') return route.continue();
      const response=await route.fetch({ignoreHTTPSErrors:true});
      assert.equal(response.status(),200);
      committedId=(await response.json()).mission.id;
      await route.abort('failed');
    });
    await create.click();
    await page.getByText('La mission n’a pas été confirmée.', {exact:false}).waitFor();
    assert.ok(committedId);
    await page.unroute('**/api/native/runtime');
    await Promise.all([page.waitForURL(/\/missions(?:\?[^#]*)?#mission-/),create.click()]);
    const state=async()=>await (await context.request.get(origin+'/api/native/runtime',{ignoreHTTPSErrors:true})).json();
    let result=await state();
    assert.equal(result.session.mission.id,committedId);
    assert.equal(result.missions.filter(m=>m.id===committedId).length,1);
    await page.reload();
    assert.equal((await state()).session.mission.id,committedId);
    await page.goto(origin+'/missions');
    await page.getByLabel('Mission autorisée',{exact:true}).selectOption(committedId);
    await Promise.all([
      page.waitForURL(/\/missions(?:\?[^#]*)?#mission-/),
      page.getByRole('button',{name:'Reprendre cette mission',exact:true}).click()
    ]);
    result=await state();
    assert.equal(result.session.mission.id,committedId);
    const denied=await context.request.post(origin+'/api/native/runtime',{
      ignoreHTTPSErrors:true,headers:{origin},data:{action:'selectMission',missionId:committedId,expectedSessionId:'native:wrong'}
    });
    assert.equal(denied.status(),409);
    assert.equal((await denied.json()).code,'NATIVE_SESSION_SELECTION_CHANGED');
    assert.equal((await state()).session.mission.id,committedId);
  } finally { await browser.close(); }
});

test('contact-bound mission stays linked through creation, reload and selection',async()=>{
  const pin=createHash('sha256').update(new X509Certificate(readFileSync('/tmp/native-runtime-cert.pem')).publicKey.export({type:'spki',format:'der'})).digest('base64');
  const browser=await chromium.launch({headless:true,args:['--no-sandbox','--ignore-certificate-errors-spki-list='+pin]});
  try {
    const context=await browser.newContext({ignoreHTTPSErrors:true});
    await context.addCookies([{name:'clara_auth_session',value:'E'.repeat(43),url:origin},{name:'NEXT_LOCALE',value:'fr',url:origin}]);
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    await page.goto(origin+'/clara');
    await revealContextSelection(page);
    const panel=page.getByRole('region',{name:'Contexte canonique privé',exact:true});
    await panel.locator('select').nth(0).selectOption('w');
    await panel.locator('select').nth(1).selectOption('c1');
    await panel.locator('select').nth(2).selectOption('p1');
    await Promise.all([page.waitForEvent('load'),panel.getByRole('button',{name:'Créer un nouveau fil',exact:true}).click()]);
    await revealBusinessContext(page);
    await page.getByLabel('Contact / prospect',{exact:true}).selectOption('prospect-a');
    await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'Sélectionner le contact',exact:true}).click()]);
    const state=async()=>await (await context.request.get(origin+'/api/native/runtime')).json();
    const before=await state();
    assert.equal(before.session.acquisitionSubmissionId,'prospect-a');
    await page.goto(origin+'/missions');
    await page.getByLabel('Titre de la mission',{exact:true}).fill('Mission fictive liée au contact');
    await page.getByLabel('Objectif de la mission',{exact:true}).fill('Vérifier le lien autorisé');
    await Promise.all([page.waitForURL(/\/missions(?:\?[^#]*)?#mission-/),page.getByRole('button',{name:'Créer la mission',exact:true}).click()]);
    await page.getByRole('heading',{name:'Mission fictive liée au contact',exact:true}).waitFor();
    let created=await state();
    const id=created.session.mission.id;
    assert.equal(created.session.acquisitionSubmissionId,'prospect-a');
    assert.equal(created.session.mission.acquisitionSubmissionId,'prospect-a');
    await page.reload();
    assert.equal((await state()).session.mission.id,id);
    await page.goto(origin+'/missions');
    await page.getByLabel('Mission autorisée',{exact:true}).selectOption(id);
    await Promise.all([page.waitForURL(/\/missions(?:\?[^#]*)?#mission-/),page.getByRole('button',{name:'Reprendre cette mission',exact:true}).click()]);
    await page.getByRole('heading',{name:'Mission fictive liée au contact',exact:true}).waitFor();
    await page.reload();
    const selected=await state();
    assert.equal(selected.session.mission.id,id);
    assert.equal(selected.session.acquisitionSubmissionId,'prospect-a');
    assert.equal(selected.session.mission.acquisitionSubmissionId,'prospect-a');
    assert.equal(selected.missions.filter(m=>m.id===id).length,1);
    assert.notEqual(selected.data.sessionId,created.data.sessionId,'selection must preserve the previous thread');
    const denied=await context.request.post(origin+'/api/native/runtime',{headers:{origin},data:{action:'selectAcquisition',submissionId:'prospect-b',expectedSessionId:'native:wrong'}});
    assert.equal(denied.status(),409);
    assert.equal((await denied.json()).code,'NATIVE_SESSION_SELECTION_CHANGED');
  } finally {await browser.close();}
});
