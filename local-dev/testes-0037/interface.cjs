const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
 try{
 for(const width of [390,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});
  page.setDefaultTimeout(3600);
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.message)});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='https://portal.test')return route.abort();
   const path='.'+url.pathname;
   if(path==='./entrar.html')return route.fulfill({contentType:'text/html',body:fs.readFileSync(path,'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'')});
   if(!fs.existsSync(path))return route.fulfill({status:404});
   return route.fulfill({path,...(path.endsWith('mjs')?{contentType:'application/javascript'}:{})});
  });
  await page.goto('https://portal.test/entrar.html');
  await page.evaluate(async()=>{
   const {mountProfessorPanel}=await import('/scripts/portal/professor.mjs');
   const teacher=document.querySelector('#teacher-view');
   teacher.hidden=false;
   document.querySelector('#login-view').hidden=true;
   const {createPortalApi}=await import('/scripts/portal/api.mjs');
   const realApi=createPortalApi({
    storage:{from:()=>({upload:async()=>({})})},
    rpc:async(name,args)=>{window.sent={name,...args};return {data:'pdf-id'};}
   });
   realApi.getAccess=async()=>({status:'professor'});
   const groups=[];
   const students=[{nome:'Ana',email:'ana@example.invalid',user_id:'a',ativo:true}];
   const api={listStudents:async()=>students,listTeacherMaterials:async()=>[],turmas:async(action,data)=>{
    if(action==='listar')return structuredClone(groups);
    if(action==='criar')groups.push({...data,id:'um',versao:1,alunos:[],envios:[]});
    if(action==='adicionar'){groups[0].alunos.push(data.aluno);groups[0].versao++;}
   },publishMaterial:realApi.publishMaterial.bind(realApi)};
   for(const b of teacher.querySelectorAll('[data-teacher-page]'))b.onclick=()=>{
    for(const item of teacher.querySelectorAll('[data-teacher-page]')){
     document.getElementById(item.dataset.teacherPage).hidden=item!==b;
     item.setAttribute('aria-pressed',String(item===b));
    }
   };
   window.panel=mountProfessorPanel({root:teacher,api,message:text=>window.feedback=text});
   await panel.open();
  });
  await page.click('[data-teacher-page=teacher-turmas]');
  await page.click('#tur-new');
  await page.fill('#tur-form [name=nome]','ENEM • Manhã');
  await page.selectOption('#tur-form [name=modalidade]','turma-enem');
  await page.selectOption('#tur-form [name=turno]','manha');
  await page.click('#tur-form .btn.dark');
  await page.selectOption('#tur-grid select','a');
  await page.click('#tur-grid button:text("Adicionar")');
  await page.waitForSelector('#tur-grid summary:text("Ana")');
  for(const theme of ['light','dark']){
   await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   if(process.env.TUR_SHOTS)await page.screenshot({path:process.env.TUR_SHOTS+'/'+theme+width+'.png',fullPage:true});
  }
  await page.click('#tur-grid button:text("Enviar PDF")');
  assert.match(await page.innerText('#teacher-material-destination'),/Ana/);
  await page.fill('#teacher-material-title','Vetores');
  await page.selectOption('#teacher-material-subject','fisica');
  await page.fill('#teacher-material-date','10022027');
  await page.setInputFiles('#teacher-material-file',{name:'teste.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
  page.on('dialog',d=>d.accept());
  await page.click('#teacher-material-form [type=submit]');
  await page.waitForFunction(()=>window.sent || window.feedback?.startsWith("0 arquivo"));if(!await page.evaluate(()=>window.sent))throw Error(await page.evaluate(()=>window.feedback));
  const sent=await page.evaluate(()=>window.sent);
  assert.equal(sent.name,'turmas37');assert.equal(sent.acao,'publicar');
  assert.deepEqual(sent.dados.alunos,['a']);
  assert.equal(sent.dados.metadata.publico,'individual');
  assert.equal(sent.dados.versao,2);
  await page.evaluate(()=>window.panel.clear());
  assert.equal(await page.innerText('#tur-grid'),'');
  assert.deepEqual(errors,[]);
  console.log('TUR-01 UI OK',width);
  await page.close();
 }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
