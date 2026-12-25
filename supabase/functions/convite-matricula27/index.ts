import {createClient} from 'npm:@supabase/supabase-js@2.75.0';
const origin=Deno.env.get('PORTAL_ALLOWED_ORIGIN')!;
const redirectTo=Deno.env.get('PORTAL_AUTH_REDIRECT_URL')!;
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const headers={'Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type'};
const reply=(status:number,body:object={})=>Response.json(body,{status,headers});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply(405);
 try{
  const bearer=/^Bearer (\S+)$/i.exec(req.headers.get('Authorization')||'');
  if(!bearer)return reply(401);
  const {data:{user},error}=await db.auth.getUser(bearer[1]);
  if(error||!user)return reply(401);
  const prof=await db.from('professores').select('user_id').eq('user_id',user.id).maybeSingle();
  if(prof.error||!prof.data)return reply(403);
  const b=await req.json();
  const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
  const nome=typeof b.nome==='string'?b.nome.trim():'';
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>254||nome.length<3||nome.length>160||
   b.confirmar!==true||redirectTo!==origin+'/profgabrielpiovesana/conta.html')return reply(400);
  const found=await db.from('alunos').select('user_id').eq('email',email).maybeSingle();
  if(found.error||found.data)return reply(409);
  const invite=await db.auth.admin.inviteUserByEmail(email,{redirectTo,data:{nome}});
  if(invite.error||!invite.data.user?.id||invite.data.user.email_confirmed_at)return reply(409);
  const id=invite.data.user.id;
  const created=await db.from('alunos').insert({user_id:id,nome,email,cobranca_automatica:true});
  if(created.error)return reply(409);
  return reply(201,{id});
 }catch{return reply(503)}
});
