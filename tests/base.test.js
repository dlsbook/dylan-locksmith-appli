'use strict';
/* Le technicien appelle ici le serveur directement, sans passer par l'appli : ce que ferait quelqu'un qui modifie l'adresse ou les données du navigateur. */
const {test,before,after}=require('node:test'), A=require('node:assert/strict'), L=require('./local.js');
let b,P,dylan,alex,sam,intrus;
const r=(q,f,a)=>L.rpc(P,q,f,a), refuse=(p,m=/./)=>A.rejects(p,e=>e.code==='42501'&&m.test(e.message)), invalide=p=>A.rejects(p,e=>['22023','22P02'].includes(e.code));
const SIG='data:image/png;base64,AAAA', ligne=(x={})=>({lid:'l1',kind:'libre',label:'Cylindre',qty:1,ht:100,tva:10,rem:0,pu:null,...x});
const dossier=(id,cid,x={})=>({id,cid,zone:'paris',soir:false,lines:[ligne({achat:41.37})],notes:'',step:1,sent:false,avant:[],apres:[],sig1:null,sig2:null,pay:null,obs:{motifs:[],trav:[],txt:''},att:{k:'',m:[]},ac:{on:false,mode:'pct',val:30,m:'Virement',paidAt:null,paid:0},...x});
const cl=(id,nom,x={})=>({id,nom,adr:'1 rue du Test',cp:'75011',ville:'Paris',tel:'0600000001',email:nom.toLowerCase()+'@exemple.fr',code:'12A45',type:'part',...x});
const lire=async(q,id)=>(await r(q,'charger')).dossiers.find(d=>d.id===id);

before(async()=>{ b=await L.base(); P=b.pool;
  await P.query("insert into prive.invitations(email,role,nom) values ('dylan@exemple.fr','dylan','Dylan')");
  dylan=await L.creer(P,'dylan@exemple.fr','x');
  await r(dylan,'inviter_technicien',{p_email:' Alex@Exemple.fr ',p_nom:'Alex'}); await r(dylan,'inviter_technicien',{p_email:'sam@exemple.fr',p_nom:'Sam'});
  alex=await L.creer(P,'alex@exemple.fr','x'); sam=await L.creer(P,'sam@exemple.fr','x');
  intrus=await L.creer(P,'intrus@exemple.fr','x',true,{role:'dylan',app_role:'dylan'});
  await r(dylan,'enregistrer_prix',{p_vente:{valid:{'p04-01':{des:'Carénée',prix:900}},prices:{k1:[338.18,138.18,60]},mine:[]},p_secret:{valid:{'p04-01':{achat:512.34,chrono:'778899'}},sup:{'p04-01':{pro:512.34}},achats:{k1:[201.55,null,null]}},p_version:0});
  for(const [c,n] of [['cA','Martin'],['cS','Durand'],['cD','Petit'],['cP','Bernard']]) await r(dylan,'enregistrer_client',{p_client:cl(c,n)});
  await r(dylan,'enregistrer_dossier',{p_dossier:dossier('dA','cA',{tech:alex,acc:'ok'})});
  await r(dylan,'enregistrer_dossier',{p_dossier:dossier('dS','cS',{tech:sam,acc:'ok'})});
  await r(dylan,'enregistrer_dossier',{p_dossier:dossier('dD','cD',{tech:'dylan'})});
  await r(dylan,'enregistrer_dossier',{p_dossier:dossier('dP','cP',{tech:alex,acc:'pending',notes:'note privée'})});
});
after(()=>b&&b.fin());

const DYLAN={enregistrer_prix:{p_vente:{},p_secret:{},p_version:1},supprimer_brouillon:{p_id:'dA'},inviter_technicien:{p_email:'z@exemple.fr',p_nom:'Z'},annuler_invitation:{p_email:'z@exemple.fr'},regler_technicien:{p_id:null,p_actif:true,p_peut_modifier_prix:true},valider_document:{p_id:null,p_doc:'cni',p_ok:true},effacer_alerte:{p_id:1}};
const TECH={repondre_intervention:{p_id:'dP',p_accepte:true},reactiver_intervention:{p_id:'dA'},changer_disponibilite:{p_en_ligne:true},deposer_document:{p_doc:'cni'},signer_contrat:{p_contrat:'st'}};
const DEUX={repere:{},charger:{},dossier_entier:{p_id:'dA'},enregistrer_client:{p_client:cl('cX','X')},enregistrer_dossier:{p_dossier:dossier('dX','cA')},attribuer_numero:{p_id:'dA',p_type:'devis'},noter_envoi:{p_id:'dA',p_quoi:'x'}};

test('aucune fonction ouverte n’échappe à cette liste',async()=>{ const f=(await P.query("select proname from pg_proc where pronamespace='public'::regnamespace")).rows.map(x=>x.proname).sort(); A.deepEqual(f,[...Object.keys(DYLAN),...Object.keys(TECH),...Object.keys(DEUX)].sort()); });
for(const f of Object.keys(DYLAN)) test('un technicien ne peut pas appeler '+f,async()=>{ const a={...DYLAN[f]}; if('p_id' in a&&a.p_id===null) a.p_id=alex; await refuse(r(alex,f,a),/Réservé à Dylan/); });
test('sans compte, ou avec un compte non invité, tout est refusé',async()=>{ for(const [f,a] of Object.entries({...DYLAN,...TECH,...DEUX})){ await refuse(r(null,f,a)); await refuse(r(intrus,f,a),/inconnu ou bloqué/); } });
test('les tables sont fermées à tous, en lecture comme en écriture',async()=>{ const t=(await P.query("select tablename t from pg_tables where schemaname='prive'")).rows; A.ok(t.length>=10); for(const {t:n} of t) for(const q of [null,alex,dylan]){ await refuse(L.comme(P,q,`select * from prive.${n}`)); await refuse(L.comme(P,q,`delete from prive.${n}`)); }
  await refuse(L.comme(P,alex,`update prive.profils set role='dylan'`)); await refuse(L.comme(P,alex,'select prive.exige_dylan()')); await refuse(L.comme(P,alex,'select * from auth.users'));
  A.equal((await P.query("select count(*)::int n from pg_tables where schemaname='public'")).rows[0].n,0); });
test('le rôle demandé à l’inscription est ignoré, une adresse non confirmée n’ouvre rien',async()=>{ await r(dylan,'inviter_technicien',{p_email:'lou@exemple.fr',p_nom:'Lou'}); const lou=await L.creer(P,'lou@exemple.fr','x',false,{role:'dylan'}); await refuse(r(lou,'charger')); await P.query('update auth.users set email_confirmed_at=now() where id=$1',[lou]); A.equal((await r(lou,'charger')).moi.role,'technicien'); });

test('un technicien ne reçoit que ses interventions, et aucun prix d’achat',async()=>{ const o=await r(alex,'charger'), t=JSON.stringify(o);
  A.deepEqual(o.dossiers.map(d=>d.id).sort(),['dA','dP']); A.deepEqual(o.clients.map(c=>c.id).sort(),['cA','cP']); A.deepEqual(o.techs.map(x=>x.nom),['Alex']);
  for(const k of ['achat','41.37','512.34','201.55','778899','chrono','secret','Durand','Petit','Sam','alertes','mails','invitations']) A.ok(!t.includes(k),k);
  A.equal(o.prix.valid['p04-01'].prix,900);
  const d=JSON.stringify(await r(dylan,'charger')); for(const k of ['41.37','512.34','201.55','778899','Durand']) A.ok(d.includes(k),k); });
test('avant d’accepter : ni téléphone, ni e-mail, ni code, ni notes',async()=>{ const o=await r(alex,'charger'), c=o.clients.find(x=>x.id==='cP'); A.equal(c.nom,'Bernard'); for(const k of ['tel','email']) A.equal(c[k],''); A.equal(c.code,undefined); A.ok(!JSON.stringify([o.dossiers.find(d=>d.id==='dP'),await r(alex,'dossier_entier',{p_id:'dP'})]).includes('note privée')); await refuse(r(alex,'enregistrer_dossier',{p_dossier:dossier('dP','cP',{version:1})})); await refuse(r(alex,'enregistrer_client',{p_client:cl('cP','Pirate')})); });
test('un technicien ne touche pas aux dossiers et clients des autres',async()=>{ for(const id of ['dS','dD']){ await refuse(r(alex,'dossier_entier',{p_id:id})); await refuse(r(alex,'enregistrer_dossier',{p_dossier:dossier(id,'cA',{version:1})})); await refuse(r(alex,'attribuer_numero',{p_id:id,p_type:'devis'})); await refuse(r(alex,'noter_envoi',{p_id:id,p_quoi:'x'})); await refuse(r(alex,'repondre_intervention',{p_id:id,p_accepte:true})); await refuse(r(alex,'reactiver_intervention',{p_id:id})); }
  await refuse(r(alex,'enregistrer_client',{p_client:cl('cS','Pirate')})); await refuse(r(alex,'enregistrer_dossier',{p_dossier:dossier('dN','cS')})); A.equal((await r(dylan,'charger')).clients.find(c=>c.id==='cS').nom,'Durand'); });
test('attribution, refus, numéros et réactivation envoyés par un technicien sont ignorés',async()=>{ const d=await lire(alex,'dA'); await r(alex,'enregistrer_dossier',{p_dossier:{...d,tech:'dylan',acc:'pending',devNo:'D-1',factNo:'F-1',refused:['x'],react:{at:new Date(),by:'Alex'},role:'dylan',notes:'ok'}}); const e=await lire(dylan,'dA'); A.equal(e.tech,alex); A.equal(e.acc,'ok'); A.equal(e.devNo,null); A.equal(e.factNo,null); A.deepEqual(e.refused,[]); A.equal(e.react,null); A.equal(e.notes,'ok'); A.equal(e.lines[0].achat,41.37); });
test('prix de vente imposés, sauf si Dylan donne le droit',async()=>{ const d=await lire(alex,'dA'), essai=l=>r(alex,'enregistrer_dossier',{p_dossier:{...d,lines:l}}), n=x=>ligne({lid:'l2',...x});
  for(const l of [ligne({ht:50}),ligne({rem:20}),n({ht:5}),n({ht:1,src:'k1|0'}),n({kind:'produit',key:'p04-01',ht:10}),n({kind:'presta',key:'claq-s',ht:null,pu:1}),n({kind:'presta',key:'claq-s',ht:null,pu:220})]) await refuse(essai([l]),/fixé par Dylan/);
  let v=await essai([d.lines[0],n({ht:338.18,src:'k1|0'}),n({lid:'l3',kind:'produit',key:'p04-01',ht:900}),n({lid:'l4',kind:'presta',key:'claq-s',ht:null,pu:165}),n({lid:'l5',kind:'produit',key:'inconnu',ht:null})]);
  await r(dylan,'regler_technicien',{p_id:alex,p_actif:null,p_peut_modifier_prix:true}); v=await r(alex,'enregistrer_dossier',{p_dossier:{...d,version:v,lines:[ligne({ht:80})]}}); await r(dylan,'regler_technicien',{p_id:alex,p_actif:null,p_peut_modifier_prix:false}); await refuse(r(alex,'enregistrer_dossier',{p_dossier:{...d,version:v,lines:[ligne({ht:70})]}}),/fixé par Dylan/); });
test('données piégées refusées',async()=>{ const d=await lire(alex,'dA'), essai=x=>invalide(r(alex,'enregistrer_dossier',{p_dossier:{...d,...x}})), X='"><img src=x onerror=alert(1)>';
  for(const x of [{avant:[X]},{avant:['data:image/svg+xml;base64,AAAA']},{sig1:X},{zone:X},{devAt:X},{step:X},{lines:[ligne({qty:X})]},{lines:[ligne({ht:X})]},{lines:[ligne({photo:X})]},{lines:[ligne({key:X})]},{lines:[ligne(),ligne()]},{pay:{m:'x',at:X}}]) await essai(x);
  await A.rejects(r(alex,'enregistrer_dossier',{p_dossier:dossier('d"><b>','cA')})); await r(alex,'enregistrer_dossier',{p_dossier:{...d,lines:[{...d.lines[0],photo:'https://exemple.fr/a.jpg'}]}}); });
test('numéros à la suite, même demandés en même temps ; devis signé et facture figés',async()=>{ for(let i=0;i<6;i++) await r(dylan,'enregistrer_dossier',{p_dossier:dossier('dN'+i,'cD',{tech:'dylan'})});
  const n=(await Promise.all([0,1,2,3,4,5].map(i=>r(dylan,'attribuer_numero',{p_id:'dN'+i,p_type:'devis'})))).map(x=>+x.no.slice(-4)).sort((a,b)=>a-b); A.deepEqual(n,n.map((_,i)=>n[0]+i));
  await invalide(r(dylan,'attribuer_numero',{p_id:'dN0',p_type:'facture'})); let d=await lire(dylan,'dN0'); d.version=await r(dylan,'enregistrer_dossier',{p_dossier:{...d,sig1:SIG,sig1At:new Date()}});
  await refuse(r(dylan,'enregistrer_dossier',{p_dossier:{...d,sig1:SIG,lines:[ligne({ht:1})]}})); const f=await r(dylan,'attribuer_numero',{p_id:'dN0',p_type:'facture'}); A.match(f.no,/^F-20\d\d-0001$/); A.equal((await r(dylan,'attribuer_numero',{p_id:'dN0',p_type:'facture'})).no,f.no);
  await refuse(r(dylan,'enregistrer_dossier',{p_dossier:{...d,version:f.version,sig1:null}}),/Facture émise/); });
test('deux appareils : la version périmée n’écrase pas la plus récente',async()=>{ const d=await lire(dylan,'dD'); await r(dylan,'enregistrer_dossier',{p_dossier:{...d,notes:'un'}}); await A.rejects(r(dylan,'enregistrer_dossier',{p_dossier:{...d,notes:'deux'}}),{code:'40001'}); A.equal((await lire(dylan,'dD')).notes,'un'); });
test('intervention terminée : fermée au technicien, qui peut la réactiver ; Dylan est prévenu',async()=>{ await r(dylan,'enregistrer_dossier',{p_dossier:dossier('dT','cA',{tech:alex,acc:'ok',sent:true,sig1:SIG,avant:[SIG],pay:{m:'Virement',at:new Date()}})}); let d=await lire(alex,'dT'); A.equal(d.leger,true); A.equal(d.sig1,true); A.deepEqual((await r(alex,'dossier_entier',{p_id:'dT'})).avant,[SIG]);
  await refuse(r(alex,'enregistrer_dossier',{p_dossier:{...d,notes:'x'}}),/terminée/); await r(alex,'reactiver_intervention',{p_id:'dT'}); d=await lire(alex,'dT'); await r(alex,'enregistrer_dossier',{p_dossier:{...d,notes:'x',pay:null}}); const e=await lire(dylan,'dT'); A.equal(e.notes,'x'); A.ok(e.pay); A.deepEqual(e.avant,[SIG]); A.match((await r(dylan,'charger')).alertes[0].txt,/Alex a réactivé/); });
test('un prix d’achat ne peut pas passer dans la partie visible des techniciens',()=>invalide(r(dylan,'enregistrer_prix',{p_vente:{valid:{x:{prix:1,achat:2}}},p_secret:{},p_version:1})));
test('refuser rend l’intervention ; bloquer coupe tout de suite l’accès',async()=>{ await r(alex,'repondre_intervention',{p_id:'dP',p_accepte:false}); const d=await lire(dylan,'dP'); A.equal(d.tech,null); A.deepEqual(d.refused,[alex]); await refuse(r(alex,'repondre_intervention',{p_id:'dP',p_accepte:true})); A.ok(!(await r(alex,'charger')).clients.some(c=>c.id==='cP'));
  await r(dylan,'regler_technicien',{p_id:alex,p_actif:false,p_peut_modifier_prix:null}); for(const f of Object.keys({...DEUX,...TECH})) await refuse(r(alex,f,{...DEUX,...TECH}[f]),/bloqué/); });
