const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const dir=process.env.MAT_SHOTS;
const mock=`
import {termo} from '/scripts/campanhas/termo27.mjs';
const client={
 auth:{getUser:async()=>({data:{user:{id:'demo'}}}),signOut:async()=>({}),onAuthStateChange:f=>window.onAuth=f},
 from(table){
   const row=table==='alunos'?{nome:'Ana',ativo:true}:null;
   const q={data:[],select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,in:()=>q,maybeSingle:async()=>({data:row})};
   return q;
 },
 async rpc(name){
   if(name==='meu_status_mensalidade')return {data:{habilitada:true,acesso_valido:true,tem_faturas:true,somente_enviados:!!window.restrita,disciplinas_individuais:window.fisica ? ['fisica'] : []}};
   if(name!=='minha_matricula38')return {data:[]};
   if(window.fail)return {error:{code:'42501'}};
   if(window.legacy)return {data:{estado:'sem_aceite'}};
   return {data:{estado:'ativa',modalidade:'turma-enem',inicio:'2027-02-01',primeira:25000,renovacao:25000,
    aceite:'2027-01-12T20:45:00Z',termo:termo.versao+'\\n\\nPreparatório ENEM · 2 encontros por semana\\nInício em 01/02/2027 · A definir\\n\\nTurma · Manhã · On-line\\n\\n'+termo.texto}};
 }
};
export const getClient=async()=>client,getSessionClient=getClient;
`;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
 try{
 for(const width of [1440,390,360,320]){
  const page=await browser.newPage({viewport:{width,height:900}});
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.on('console',msg=>{if(msg.type()==='error')console.log(msg.text().slice(0,160))});
  await page.addInitScript(w=>{window.restrita=w===360||w===390;window.fisica=w===390},width);
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='https://portal.test')return route.abort();
   const file='.'+decodeURIComponent(url.pathname);
   if(file==='./scripts/portal/client.mjs')return route.fulfill({contentType:'application/javascript',body:mock});
   if(!fs.existsSync(file))return route.fulfill({status:404});
   return route.fulfill({path:file,...(file.endsWith('mjs')?{contentType:'application/javascript'}:{})});
  });
  await page.goto('https://portal.test/entrar.html');
  await page.waitForSelector('#student-view');
  assert.equal(await page.isVisible('#subject-fisica'),width!==360);
  assert.equal(await page.locator('#subject-choices [data-conhecer]:visible').count(),width===360?2:width===390?1:0);
  assert.equal(await page.locator('#subject-choices :disabled:visible').count(),2);
  assert.equal(await page.locator('#subject-choices a[href="beneficios.html"]:visible').count(),1);
  assert.equal(await page.locator('#subject-choices > :visible').first().getAttribute('id'),width===360?'subject-individual':width===390?'subject-fisica':'subject-matematica');
  for(const theme of ['dark','light']){
   await page.evaluate(t=>{document.activeElement.blur();document.documentElement.dataset.theme=t},theme);await page.waitForTimeout(450);
   if(dir)await page.screenshot({path:path.join(dir,'inicio-'+theme+width+'.png'),fullPage:true});
   if(theme==='dark'){
    await page.click('#student-profile summary');
    await page.click('#open-enrollment');
   }else await page.click('[data-hub=enrollment]');
   await page.waitForSelector('#enroll-data');
   assert.match(await page.innerText('#enroll-facts'),/Manhã · On-line/);
   assert.match(await page.innerText('#enroll-facts'),/2 encontros/);
   assert.match(await page.innerText("#enroll-facts"),/Julho/);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 && document.querySelector('#enrollment').scrollWidth<=document.querySelector('#enrollment').clientWidth+1));
   if(dir)await page.screenshot({path:path.join(dir,'contrato-'+theme+width+'.png')});
   await page.click('#enroll-details summary');
   assert.match(await page.innerText('#enroll-text'),/Contratante/);
   const [download]=await Promise.all([page.waitForEvent('download'),page.click('#enroll-pdf')]).catch(async e=>{console.log(await page.evaluate(()=>[document.getElementById('enrollment').open,document.getElementById('enroll-message').textContent]));throw e});
   assert.equal(download.suggestedFilename(),'minha-matricula.pdf');
   assert(fs.readFileSync(await download.path()).subarray(0,5).equals(Buffer.from('%PDF-')));
   if(dir)await download.saveAs(path.join(dir,'contrato-demo.pdf'));
   await page.keyboard.press('Escape');
   await page.waitForSelector('#enroll-text:empty',{state:'attached'});
  }
  await page.evaluate(()=>window.legacy=true);
  await page.click('[data-hub=enrollment]');
  await page.waitForSelector('#enroll-message:text("Ainda não")');
  assert(!await page.isVisible('#enroll-pdf'));
  await page.click('#enroll-close');
  await page.evaluate(()=>window.fail=true);
  await page.click('[data-hub=enrollment]');
  await page.waitForSelector('#enroll-message:text("não tem acesso")');
  await page.evaluate(()=>window.onAuth('SIGNED_OUT'));
  assert(!await page.isVisible('#enrollment'));
  await page.click('[data-hub=payments]');
  await page.waitForSelector('#payments-view');
  assert.deepEqual(errors,[]);
  console.log('MAT-02 UI OK',width);
  await page.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
