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
    rpc:async(name,args)=>{
      if(name!=='acessos_individuais43') throw Error(name);
      if(args.p_recurso) window.sent=args;
      return {data:args.p_conceder?[{recurso:args.p_recurso,ate:args.p_ate,modalidade:args.p_modalidade,vigente:true}]:[]};
    }
   });
   realApi.getAccess=async()=>({status:'professor'});
   const groups=[];
   const students=[{nome:'Ana',email:'ana@example.invalid',user_id:'a',ativo:true}];
   const api={listStudents:async()=>students,listTeacherMaterials:async()=>[],turmas:async(action,data)=>{
    if(action==='listar')return structuredClone(groups);
    if(action==='criar')groups.push({...data,id:'um',versao:1,alunos:[],envios:[]});
    if(action==='adicionar'){groups[0].alunos.push(data.aluno);groups[0].versao++;}
   },publishMaterial:realApi.publishMaterial.bind(realApi),individualAccess:realApi.individualAccess.bind(realApi)};
   for(const b of teacher.querySelectorAll('[data-teacher-page]'))b.onclick=()=>{
    for(const item of teacher.querySelectorAll('[data-teacher-page]')){
     document.getElementById(item.dataset.teacherPage).hidden=item!==b;
     item.setAttribute('aria-pressed',String(item===b));
    }
   };
   window.panel=mountProfessorPanel({root:teacher,api,message:text=>window.feedback=text});
   await panel.open();
  });
  await page.click("[data-teacher-page=teacher-alunos]");
  await page.locator('summary[aria-label="Mais opções de Ana"]').click();
  await page.getByText('Acessos individuais',{exact:true}).click();
  const form=page.locator('#teacher-students form').filter({hasText:'Gerador (em breve)'});
  await form.getByLabel('Tipo de acesso ao gerador').selectOption('pago');
  await form.getByRole('button',{name:'Salvar liberação'}).click();
  await page.waitForFunction(()=>window.sent?.p_modalidade==='pago');
  assert.equal(await page.evaluate(()=>window.sent.p_ate),null);
  await form.getByLabel('Tipo de acesso ao gerador').selectOption('cortesia');
  await form.locator('input[type=date]').fill('2030-01-15');
  await form.getByRole('button',{name:'Salvar liberação'}).click();
  await page.waitForFunction(()=>window.sent?.p_modalidade==='cortesia');
  assert.equal(await page.evaluate(()=>window.sent.p_ate),'2030-01-15');
  await form.getByRole('button',{name:'Revogar liberação'}).click();
  await page.waitForFunction(()=>window.sent?.p_conceder===false);
  assert.deepEqual(errors,[]);
  console.log('0043 UI OK',width);
  await page.close();
 }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
