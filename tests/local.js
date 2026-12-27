'use strict';
/* Base PostgreSQL jetable + petit serveur qui imite les adresses de Supabase utilisées par l'appli (connexion et appel de fonctions).
   Les fonctions et les droits testés sont les vrais, ceux de supabase/schema.sql. La partie connexion est une imitation. */
const {execFileSync,spawnSync}=require('node:child_process'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), http=require('node:http'), crypto=require('node:crypto');
const {Pool}=require('pg');
const RACINE=path.join(__dirname,'..'), SECRET=crypto.randomBytes(32), CLE='cle-publique-de-test';

function binaires(){ if(process.env.PG_BIN) return process.env.PG_BIN; const b='/usr/lib/postgresql'; if(fs.existsSync(b)) return path.join(b,fs.readdirSync(b).sort((x,y)=>y-x)[0],'bin'); return path.dirname(execFileSync('which',['initdb'],{encoding:'utf8'}).trim()); }
async function base(){ const bin=binaires(), dir=fs.mkdtempSync(path.join(os.tmpdir(),'dl-pg-')), root=process.getuid&&process.getuid()===0, opt={stdio:'pipe',cwd:dir};
  if(root){ const n=f=>+execFileSync('id',[f,'postgres'],{encoding:'utf8'}); opt.uid=n('-u'); opt.gid=n('-g'); fs.chownSync(dir,opt.uid,opt.gid); }
  execFileSync(path.join(bin,'initdb'),['-D',path.join(dir,'d'),'-U','postgres','-A','trust','-E','UTF8','--locale=C.UTF-8'],opt);
  execFileSync(path.join(bin,'pg_ctl'),['-D',path.join(dir,'d'),'-w','-l',path.join(dir,'log'),'-o',`-k ${dir} -c listen_addresses='' -c fsync=off`,'start'],{...opt,stdio:'ignore'});
  const pool=new Pool({host:dir,user:'postgres',database:'postgres',max:8});
  await pool.query(fs.readFileSync(path.join(__dirname,'supabase-local.sql'),'utf8'));
  const schema=fs.readFileSync(path.join(RACINE,'supabase/schema.sql'),'utf8'); await pool.query(schema); await pool.query(schema); // deux fois : il doit pouvoir être relancé
  return {pool,fin:async()=>{ await pool.end(); spawnSync(path.join(bin,'pg_ctl'),['-D',path.join(dir,'d'),'-m','immediate','stop'],opt); fs.rmSync(dir,{recursive:true,force:true}); }}; }

const b64=o=>Buffer.from(typeof o==='string'?o:JSON.stringify(o)).toString('base64url'), signer=t=>crypto.createHmac('sha256',SECRET).update(t).digest('base64url');
const jeton=sub=>{ const t=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600}); return t+'.'+signer(t); };
function lire(j){ const [a,b,s]=String(j).split('.'); if(!s||signer(a+'.'+b)!==s) return null; const c=JSON.parse(Buffer.from(b,'base64url')); return c.exp*1000>Date.now()?c:null; }

/* Exécute du SQL comme le ferait Supabase pour cette personne (ou pour un visiteur si sub est vide). */
async function comme(pool,sub,sql,params){ const c=await pool.connect(); try{ await c.query('begin'); await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify(sub?{sub,role:'authenticated'}:{role:'anon'})]); await c.query('set local role '+(sub?'authenticated':'anon')); const r=await c.query(sql,params); await c.query('commit'); return r.rows; }catch(e){ await c.query('rollback'); throw e; } finally{ c.release(); } }
async function rpc(pool,sub,f,args={}){ if(!/^[a-z_]+$/.test(f)) throw Object.assign(new Error('nom'),{code:'PGRST202'}); const k=Object.keys(args); if(k.some(x=>!/^[a-z_]+$/.test(x))) throw Object.assign(new Error('nom'),{code:'PGRST202'});
  const r=await comme(pool,sub,`select public.${f}(${k.map((x,i)=>`${x}=>$${i+1}`).join(',')}) as r`,k.map(x=>args[x]!==null&&typeof args[x]==='object'?JSON.stringify(args[x]):args[x])); const v=r[0].r; return typeof v==='string'&&/^\d+$/.test(v)?+v:v===''?null:v; }

const hache=p=>crypto.createHash('sha256').update(p).digest('hex');
async function creer(pool,email,mdp,confirme=true,meta={}){ const r=await pool.query('insert into auth.users(email,encrypted_password,email_confirmed_at,raw_user_meta_data) values ($1,$2,$3,$4) returning id',[email,hache(mdp),confirme?new Date():null,meta]); return r.rows[0].id; }

const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.webmanifest':'application/manifest+json'};
function serveur(pool,{enLigne=true}={}){ const ren=new Map(), journal=[]; let panne=false;
  const session=sub=>{ const r=crypto.randomBytes(12).toString('hex'); ren.set(r,sub); return {access_token:jeton(sub),refresh_token:r,expires_in:3600,token_type:'bearer'}; };
  const s=http.createServer(async(q,r)=>{ const u=new URL(q.url,'http://x'), dire=(c,o)=>{ r.writeHead(c,{'Content-Type':'application/json'}); r.end(o===undefined?'':JSON.stringify(o)); };
    let corps=''; for await(const x of q) corps+=x;
    if(/^\/(auth|rest)\//.test(u.pathname)){ if(panne) return r.destroy(); const j=corps?JSON.parse(corps):{}, h=q.headers.authorization, c=h?lire(h.replace(/^Bearer /,'')):null;
      if(q.headers.apikey!==CLE) return dire(401,{message:'No API key'}); if(h&&!c) return dire(401,{message:'JWT invalide',code:'PGRST301'});
      if(u.pathname==='/auth/v1/token'){ if(u.searchParams.get('grant_type')==='refresh_token'){ const sub=ren.get(j.refresh_token); ren.delete(j.refresh_token); return sub?dire(200,session(sub)):dire(400,{error_code:'refresh_token_not_found',msg:'Invalid Refresh Token'}); }
        const x=(await pool.query('select id,email_confirmed_at c from auth.users where email=$1 and encrypted_password=$2',[String(j.email).toLowerCase(),hache(j.password||'')])).rows[0]; return !x?dire(400,{error_code:'invalid_credentials',msg:'Invalid login credentials'}):x.c?dire(200,session(x.id)):dire(400,{msg:'Email not confirmed'}); }
      if(u.pathname==='/auth/v1/signup'){ await creer(pool,j.email.toLowerCase(),j.password,false,j.data); return dire(200,{}); }
      if(u.pathname==='/auth/v1/logout') return dire(204);
      if(u.pathname==='/auth/v1/user'&&q.method==='PUT'&&c){ await pool.query('update auth.users set encrypted_password=$2 where id=$1',[c.sub,hache(j.password)]); return dire(200,{}); }
      const m=u.pathname.match(/^\/rest\/v1\/(rpc\/)?(\w+)$/); if(!m) return dire(404,{});
      try{ if(!m[1]) return dire(200,await comme(pool,c&&c.sub,`select * from public."${m[2]}"`)); const v=await rpc(pool,c&&c.sub,m[2],j); journal.push({f:m[2],sub:c&&c.sub,v}); return dire(200,v); }
      catch(e){ return dire({'42501':c?403:401,'42P01':404,'42883':404,'40001':500}[e.code]||400,{message:e.message,code:e.code}); } }
    if(u.pathname==='/config.js'){ r.writeHead(200,{'Content-Type':TYPES['.js']}); return r.end(`window.DL_CONFIG=${JSON.stringify(enLigne?{url:adresse(),cle:CLE}:{url:'',cle:''})};`); }
    const f=path.join(RACINE,path.normalize(u.pathname==='/'?'/index.html':u.pathname)); if(!f.startsWith(RACINE)||!TYPES[path.extname(f)]||!fs.existsSync(f)) return dire(404,{}); r.writeHead(200,{'Content-Type':TYPES[path.extname(f)]}); r.end(fs.readFileSync(f)); });
  const adresse=()=>'http://127.0.0.1:'+s.address().port;
  return new Promise(ok=>s.listen(0,'127.0.0.1',()=>ok({url:adresse(),journal,panne:v=>panne=v,fin:()=>new Promise(x=>{ s.closeAllConnections(); s.close(x); })}))); }
module.exports={RACINE,base,serveur,comme,rpc,creer};
