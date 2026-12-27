"use strict";
/* Connexion et données partagées. Chargé après app.js ; ne fait rien tant que config.js n'a pas d'adresse.
   Le rôle affiché ici ne sert qu'à choisir les écrans. Ce qui protège les données, c'est la base : elle relit le rôle du compte à chaque appel (supabase/schema.sql). */
const DL=(()=>{
  const C=window.DL_CONFIG||{}, CLE='dl-session', BASE=String(C.url||'').replace(/\/+$/,'');
  let ses=null, pret=false, vuC={}, vuD={}, ver={}, vuP='', verP=0, droits={}, rep=0, minuteur, enCours=null, sale=false, horsLigne=false;
  try{ ses=JSON.parse(localStorage.getItem(CLE)||'null'); }catch(e){}
  const garder=s=>{ ses=s; try{ s?localStorage.setItem(CLE,JSON.stringify(s)):localStorage.removeItem(CLE); }catch(e){} };
  const sess=r=>garder({a:r.access_token,r:r.refresh_token,x:Date.now()+(r.expires_in||3600)*1000});

  async function http(chemin,corps,methode,jeton){ let r;
    try{ r=await fetch(BASE+chemin,{method:methode||'POST',headers:{'Content-Type':'application/json',apikey:C.cle,...(jeton?{Authorization:'Bearer '+jeton}:{})},body:corps===undefined?undefined:JSON.stringify(corps),cache:'no-store',signal:AbortSignal.timeout(30000)}); }
    catch(e){ throw Object.assign(new Error('Pas de réseau'),{reseau:true}); }
    const t=await r.text(); let j=null; try{ j=t?JSON.parse(t):null; }catch(e){}
    if(!r.ok) throw Object.assign(new Error((j&&(j.message||j.msg||j.error_description))||'Le serveur ne répond pas'),{statut:r.status,code:j&&(j.code||j.error_code),reseau:r.status>=502});
    return j; }
  let renouv=null;
  const renouveler=()=>renouv||(renouv=http('/auth/v1/token?grant_type=refresh_token',{refresh_token:ses.r}).then(sess).finally(()=>renouv=null));
  async function jeton(){ if(!ses) throw new Error('Non connecté'); if(ses.x-Date.now()<60000){ try{ await renouveler(); }catch(e){ if(!e.reseau) sortir('Ta connexion a expiré : reconnecte-toi'); throw e; } } return ses.a; }
  async function rpc(f,args){ try{ return await http('/rest/v1/rpc/'+f,args||{},'POST',await jeton()); }
    catch(e){ if(e.statut===401) sortir('Ta connexion a expiré : reconnecte-toi'); if(e.code==='42501'&&/inconnu ou bloqué/.test(e.message)) sortir('Ce compte n’a pas accès à l’appli. Vois avec Dylan.'); throw e; } }
  /* On recharge la page : rien de ce qui était affiché ne reste en mémoire. */
  function sortir(m){ const s=ses; pret=false; garder(null); try{ if(m) sessionStorage.setItem('dl-mot',m); }catch(e){} if(s&&!m) http('/auth/v1/logout?scope=local',{},'POST',s.a).catch(()=>{}).finally(()=>location.reload()); else location.reload(); }

  /* ---------- Du serveur vers l'écran ---------- */
  const dates=o=>JSON.parse(JSON.stringify(o),(k,v)=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|\+00:00)$/.test(v)?new Date(v):v);
  function poserPrix(p,boss){ const s=boss&&p.secret||{}; S.valid={}; Object.entries(p.valid||{}).forEach(([k,v])=>S.valid[k]={...v,...((s.valid||{})[k]||{})}); S.sup=s.sup||{};
    const mine=p.mine||[]; S.models=[...mine.map(m=>JSON.parse(JSON.stringify(m))),...S.models.filter(m=>!/^m\d{6,}$/.test(m.id))];
    S.models.forEach(m=>{ const P=(p.prices||{})[m.id], A=(s.achats||{})[m.id]; m.lines.forEach((l,i)=>{ if(l.kind==='presta') return; if(P) l.ht=P[i]??null; if(A&&A[i]!=null) l.achat=A[i]; else delete l.achat; }); if(P) delete m.prop; }); }
  function paquetPrix(){ const P=S.models.filter(m=>m.lines.some(l=>l.ht!=null||l.achat!=null)), sans=o=>{ const {achat,chrono,...r}=o; return r; };
    return {vente:{valid:Object.fromEntries(Object.entries(S.valid).map(([k,v])=>[k,sans(v)])),prices:Object.fromEntries(P.map(m=>[m.id,m.lines.map(l=>l.ht??null)])),mine:S.models.filter(m=>/^m\d{6,}$/.test(m.id)).map(m=>({...m,lines:m.lines.map(sans)}))},
      secret:{valid:Object.fromEntries(Object.entries(S.valid).filter(x=>x[1].achat!=null||x[1].chrono).map(([k,v])=>[k,{achat:v.achat,chrono:v.chrono}])),sup:S.sup||{},achats:Object.fromEntries(P.filter(m=>m.lines.some(l=>l.achat!=null)).map(m=>[m.id,m.lines.map(l=>l.achat??null)]))}}; }
  /* Première connexion de Dylan : les prix déjà saisis dans la maquette de cet appareil sont repris. */
  function anciensPrix(){ let o=null; for(const k of [STORE,PSTORE]){ try{ o=JSON.parse(localStorage.getItem(k)||'null'); }catch(e){} if(o&&o.valid) break; } if(!o||!o.valid) return false; fusionner(o); return true; }
  function fusionner(o){ Object.entries(o.valid||{}).forEach(([k,v])=>S.valid[k]={...(S.valid[k]||{}),...plein(v)}); S.sup=fusSup(S.sup,o.sup);
    (o.mine||[]).forEach(m=>{ if(!S.models.some(x=>x.id===m.id)) S.models.unshift(m); });
    Object.entries(o.prices||{}).forEach(([id,P])=>{ const m=S.models.find(x=>x.id===id); if(m) P.forEach((p,i)=>{ const l=m.lines[i]; if(!l||l.kind==='presta') return; if(p[0]!=null){ l.ht=p[0]; delete m.prop; } if(p[1]!=null) l.achat=p[1]; }); }); }

  const media=d=>JSON.stringify({sig1:d.sig1||null,sig2:d.sig2||null,avant:d.avant,apres:d.apres});
  function base(d){ d.lines.forEach(l=>{ if(!l.lid) l.lid=nid('l',0); }); const {sig1,sig2,avant,apres,version,leger,devNo,factNo,site,...r}=d; if(S.role==='tech') r.lines=r.lines.map(({achat,...l})=>l); return JSON.stringify(r); }
  const noter=d=>{ vuD[d.id]={b:base(d),m:d.leger?null:media(d)}; };
  function poser(o){ const boss=o.moi.role==='dylan'; rep=o.repere;
    S.role=boss?'boss':'tech'; S.moi=boss?'dylan':o.moi.id; S.nom=o.moi.nom;
    TECHS.splice(0,TECHS.length,...dates(o.techs).map(t=>({...t,dos:{docs:t.dos.docs||{},ctr:t.dos.ctr||{}}}))); droits=Object.fromEntries(TECHS.map(t=>[t.id,!!t.canPrice])); if(!boss) S.online=!!TECHS[0].online;
    S.clients=o.clients; S.dossiers=dates(o.dossiers); S.reqs=[]; S.notifs=dates(o.alertes||[]); S.mails=dates(o.mails||[]); S.invit=o.invitations||[];
    ver=Object.fromEntries(S.dossiers.map(d=>[d.id,d.version])); vuC=Object.fromEntries(S.clients.map(c=>[c.id,JSON.stringify(c)])); vuD={}; S.dossiers.forEach(noter);
    let repris=false; if(boss&&o.prix.version===0) repris=anciensPrix(); else poserPrix(o.prix,boss);
    verP=boss?o.prix.version:0; vuP=boss&&o.prix.version?JSON.stringify(paquetPrix()):''; pret=true; sale=false; if(repris) toast('Les prix de cet appareil sont repris sur ton compte'); }
  async function recharger(haut){ poser(await rpc('charger')); render(haut); }

  /* ---------- De l'écran vers le serveur ---------- */
  function restes(){ if(!pret) return false; const boss=S.role==='boss';
    return S.clients.some(c=>vuC[c.id]!==JSON.stringify(c))||S.dossiers.some(aEnvoyerD)||(boss&&(JSON.stringify(paquetPrix())!==vuP||TECHS.some(t=>droits[t.id]!==!!t.canPrice)||Object.keys(ver).some(id=>!S.dossiers.some(d=>d.id===id)))); }
  function aEnvoyerD(d){ if(!d.cid||(S.role==='tech'&&d.acc!=='ok')) return false; const v=vuD[d.id]; return !v||v.b!==base(d)||(!d.leger&&v.m!==media(d)); }
  async function pousser(){ const boss=S.role==='boss';
    for(const c of [...S.clients].reverse()){ const j=JSON.stringify(c); if(vuC[c.id]===j) continue; await rpc('enregistrer_client',{p_client:JSON.parse(j)}); vuC[c.id]=j; }
    for(const d of [...S.dossiers].reverse()){ if(!aEnvoyerD(d)) continue; const b=base(d), m=d.leger?null:media(d), v=vuD[d.id], pareil=!!v&&(d.leger||v.m===m);
      ver[d.id]=await rpc('enregistrer_dossier',{p_dossier:{...JSON.parse(b),...(pareil?{leger:true}:JSON.parse(m)),version:ver[d.id]}}); vuD[d.id]={b,m}; }
    if(!boss) return;
    for(const id of Object.keys(ver)) if(!S.dossiers.some(d=>d.id===id)){ await rpc('supprimer_brouillon',{p_id:id}); delete ver[id]; delete vuD[id]; }
    for(const t of TECHS) if(droits[t.id]!==!!t.canPrice){ const on=!!t.canPrice; await rpc('regler_technicien',{p_id:t.id,p_actif:null,p_peut_modifier_prix:on}); droits[t.id]=on; }
    const p=paquetPrix(), j=JSON.stringify(p); if(j!==vuP){ verP=await rpc('enregistrer_prix',{p_vente:p.vente,p_secret:p.secret,p_version:verP}); vuP=j; } }
  function envoyer(){ clearTimeout(minuteur); if(enCours) return enCours.then(()=>restes()&&!horsLigne?envoyer():undefined);
    return enCours=(async()=>{ if(!pret) return; try{ await pousser(); horsLigne=false; sale=restes(); if(sale) plusTard(300); }
      catch(e){ if(!pret) return; if(e.reseau){ horsLigne=true; sale=true; plusTard(5000); }
        else { sheet(''); S.present=null; await recharger().catch(()=>{}); toast(e.code==='40001'?'Ce dossier vient d’être modifié sur un autre appareil : voici la dernière version':e.message); } }
      finally{ enCours=null; bandeau(); } })(); }
  const plusTard=ms=>{ clearTimeout(minuteur); minuteur=setTimeout(envoyer,ms); };
  function bandeau(){ let b=document.getElementById('reseau'); if(!horsLigne){ if(b) b.remove(); return; } if(b) return;
    b=document.createElement('div'); b.id='reseau'; b.setAttribute('role','status'); b.textContent='Pas de réseau : garde l’appli ouverte, l’enregistrement reprendra tout seul'; document.body.appendChild(b); }

  /* Une action qui a besoin du serveur : on envoie d'abord ce qui attend, puis on appelle, puis on relit. */
  let occupe=false;
  async function action(f,apres){ if(occupe) return; occupe=true; try{ await envoyer(); if(horsLigne) throw new Error('Pas de réseau : réessaie dans un instant'); const r=await f(); if(apres!==false){ await recharger(); if(apres) apres(r); } return r; }
    catch(e){ if(ses) toast(e.message); return null; } finally{ occupe=false; } }
  async function numero(d,type){ const r=await action(()=>rpc('attribuer_numero',{p_id:d.id,p_type:type}),false); if(!r) return false; const x=S.dossiers.find(y=>y.id===d.id); if(!x) return false; x[type==='devis'?'devNo':'factNo']=r.no; ver[d.id]=r.version; return true; }
  let lecture=null;
  function completer(d){ if(lecture) return; lecture=rpc('dossier_entier',{p_id:d.id}).then(r=>{ const x=dates(r), i=S.dossiers.findIndex(y=>y.id===d.id); if(i<0) return; S.dossiers[i]=x; ver[x.id]=x.version; noter(x); }).catch(e=>{ S.view='home'; toast(e.message); }).finally(()=>{ lecture=null; render(true); }); }
  async function veiller(){ if(!pret||document.visibilityState!=='visible'||occupe||enCours||sale||document.querySelector('#sheet .sheet,#present .present')||/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement||{}).tagName||'')) return;
    try{ if(await rpc('repere')===rep||sale||enCours||occupe) return; const o=await rpc('charger'); if(sale||enCours||occupe||restes()) return; poser(o); render(); }catch(e){} }
  setInterval(veiller,20000); document.addEventListener('visibilitychange',veiller);
  window.addEventListener('beforeunload',e=>{ if(pret&&(sale||enCours)) e.preventDefault(); });

  return {http,rpc,sess,sortir,recharger,envoyer,action,numero,completer,fusionner,jeton,connecte:()=>!!ses,pret:()=>pret,enAttente:()=>pret&&(sale||!!enCours),marquer:()=>{ if(!pret) return; sale=true; plusTard(500); }};
})();
const aEnvoyer=()=>DL.marquer();

/* ---------- Écrans ---------- */
const RESERVE=['clients','compta','review','vigil','mails','sup','bk','techs','tdos','wipe'];
function vuePermise(){ if(S.lg==='mdp') return 'login'; if(!DL.connecte()) return 'login'; if(!DL.pret()) return 'attente';
  if(S.view==='login'||!V[S.view]||(S.role==='tech'&&RESERVE.includes(S.view))) S.view='home';
  const id=S.view==='doc'?S.docK&&S.docK[0]:['flow','attc'].includes(S.view)?S.did:null, d=id&&S.dossiers.find(x=>x.id===id);
  if((id!==null&&!d)||(S.view==='client'&&!client(S.cidV))){ S.view='home'; S.stack=[]; return 'home'; }
  if(d&&d.leger){ DL.completer(d); return 'attente'; }
  return S.view; }
V.attente=()=>({title:'Dylan Locksmith',html:`<div class="note" style="text-align:center">${S.panne?esc(S.panne):'Chargement…'}</div>${S.panne?'<button class="btn" data-a="relancer">Réessayer</button><button class="btn ghost" data-a="logout">Se déconnecter</button>':''}`});
if(EN_LIGNE) V.login=()=>{ const m=S.lg||'in', champ=(id,t,type,ac)=>`<label class="field"><span>${t}</span><input class="in" id="${id}" type="${type}" autocomplete="${ac}" value="${id==='lg-id'?esc(S.lgId||''):''}"></label>`, id=champ('lg-id','Adresse e-mail','email','username'), lien=(v,t)=>`<button class="link" style="align-self:center" data-a="lgVue" data-v="${v}">${t}</button>`;
  return {title:'Connexion',fit:true,html:`<div class="col" style="align-items:center;gap:6px;padding-top:6px"><img src="logo-main.png" alt="Dylan Locksmith" style="height:92px;width:auto"><div class="small muted">Le réflexe de confiance</div></div>
  ${m==='in'?`${id}${champ('lg-pw','Mot de passe','password','current-password')}<button class="btn" data-a="login">Se connecter</button>${lien('oubli','Mot de passe oublié ?')}${lien('new','Première connexion : créer mon mot de passe')}`
   :m==='new'?`<div class="note">Utilise l’adresse e-mail que Dylan a invitée. Tu recevras un e-mail pour la confirmer.</div>${id}${champ('lg-pw','Choisis un mot de passe (10 caractères au moins)','password','new-password')}<button class="btn" data-a="lgCreer">Créer mon mot de passe</button>${lien('in','Retour à la connexion')}`
   :m==='oubli'?`<div class="note">Tu recevras un lien par e-mail pour choisir un nouveau mot de passe.</div>${id}<button class="btn" data-a="lgOubli">Recevoir le lien</button>${lien('in','Retour à la connexion')}`
   :`<div class="note">Choisis ton nouveau mot de passe.</div>${champ('lg-pw','Nouveau mot de passe (10 caractères au moins)','password','new-password')}<button class="btn" data-a="lgMdp">Enregistrer</button>${DL.connecte()?lien('in','Annuler'):''}`}`}; };
const carteCompte=()=>`<div class="card"><div class="row"><span class="ico" style="border-radius:50%;background:var(--navy);color:var(--yellow);font-weight:700">${esc((S.nom||'?')[0])}</span><div class="grow"><b>${esc(S.nom||'')}</b><div class="small muted">${S.role==='boss'?'Gérant':'Technicien'}</div></div></div><div class="btns"><button class="btn ghost sm" data-a="lgVue" data-v="mdp">Changer mon mot de passe</button><button class="btn ghost sm" data-a="logout">Se déconnecter</button></div></div>`;
const techAcces=t=>`<div class="row between"><span class="small ${t.actif?'muted':''}" ${t.actif?'':'style="color:var(--warn);font-weight:600"'}>${t.actif?'Accès actif':'Accès bloqué'}</span><button class="btn ghost sm" style="width:auto;white-space:nowrap;flex:none" data-a="tBlock" data-v="${esc(t.id)}">${t.actif?'Bloquer l’accès':'Rétablir l’accès'}</button></div>`;
const invitations=()=>`${S.invit.length?`<div class="label">Invités, pas encore inscrits</div><div class="list">${S.invit.map(i=>`<div class="card"><div class="row between"><div class="grow"><b>${esc(i.nom)}</b><div class="small muted">${esc(i.email)}</div></div><button class="btn ghost sm" style="width:auto;flex:none" data-a="invNon" data-v="${esc(i.email)}">Annuler</button></div></div>`).join('')}</div>`:''}<button class="btn ghost" data-a="invite">${I.plus} Inviter un technicien</button><div class="note">Un technicien bloqué ne peut plus rien lire ni enregistrer, même si l’appli est restée ouverte sur son téléphone.</div>`;
const reprendrePrix=k=>{ DL.fusionner(k); render(); toast('Prix du fichier repris sur ton compte'); };

if(EN_LIGNE){
  document.body.classList.add('enligne'); $('#brief').innerHTML=''; Object.assign(S,{clients:[],dossiers:[],reqs:[],mails:[],notifs:[],invit:[],valid:{},sup:{}}); TECHS.length=0;
  V.wipe=()=>({title:'Effacer l’ancienne maquette',back:true,html:'<div class="card warn"><b>La copie de la maquette gardée sur cet appareil sera effacée</b><div class="small">Vérifie d’abord que tes prix sont bien sur ton compte. Tes données en ligne ne changent pas.</div></div>',foot:'<button class="btn" style="background:var(--warn);color:#fff" data-a="wipeOk">Effacer la copie</button><button class="btn ghost" data-a="back">Annuler</button>'});
  const pw=()=>$('#lg-pw').value, mail=()=>S.lgId=$('#lg-id').value.trim(), retour='?redirect_to='+encodeURIComponent(location.origin+location.pathname), err=e=>toast(e.code==='invalid_credentials'||/Invalid login/i.test(e.message)?'Adresse e-mail ou mot de passe incorrect':/not confirmed/i.test(e.message)?'Confirme d’abord ton adresse avec l’e-mail reçu':e.statut===429?'Trop d’essais : attends quelques minutes':e.reseau?'Pas de réseau':'Impossible pour l’instant : '+e.message);
  const ouvrir=async()=>{ S.panne=null; render(true); try{ await DL.recharger(true); }catch(e){ if(DL.connecte()){ S.panne=e.reseau?'Pas de réseau. L’appli a besoin d’Internet pour lire tes dossiers.':e.message; render(true); } } };
  const avant=(k,besoin)=>{ const o=A[k]; A[k]=v=>{ const t=besoin(v); if(!t) return o(v); DL.numero(t.d,t.type).then(ok=>{ if(ok) o(v); }); }; }, dev=()=>{ const d=dossier(); return d&&!d.devNo?{d,type:'devis'}:null; };
  avant('sendDev',()=>{ const d=dossier(); return client(d.cid).email?dev():null; });
  avant('next',()=>{ const d=dossier(); return d.step===1&&!d.sig1?dev():null; }); avant('saveDev',()=>{ const d=dossier(); return d.step===1&&!d.sig1?dev():null; });
  avant('emit',()=>{ const d=dossier(); return d.factNo?null:{d,type:'facture'}; });
  avant('convert',id=>{ const d=S.dossiers.find(x=>x.id===id); return d.factNo?null:{d,type:'facture'}; });
  const reagir=k=>{ const o=A[k]; A[k]=i=>{ const n=S.notifs[+i]; o(i); if(n) DL.rpc('effacer_alerte',{p_id:n.id}).catch(e=>toast(e.message)); }; }; reagir('notifOk'); reagir('notifOpen');
  logMail=(d,quoi)=>{ const c=client(d.cid); if(S.role==='boss') S.mails.unshift({at:new Date(),by:S.nom,cid:d.cid,what:quoi,to:c&&c.email||''}); DL.envoyer().then(()=>DL.rpc('noter_envoi',{p_id:d.id,p_quoi:quoi})).catch(()=>{}); };
  const wipe=A.wipeOk; const doc=(v,ok,m)=>{ const [id,k]=v.split('|'); DL.action(()=>DL.rpc('valider_document',{p_id:id,p_doc:k,p_ok:ok}),()=>toast(m)); };
  Object.assign(A,{ role:()=>{}, relancer:ouvrir, logout:()=>DL.envoyer().finally(()=>DL.sortir()),
    lgVue:v=>{ const i=$('#lg-id'); if(i) S.lgId=i.value.trim(); S.lg=v==='in'?null:v; render(true); },
    login:async()=>{ if(!mail()||!pw()) return toast('Tape ton adresse e-mail et ton mot de passe'); try{ DL.sess(await DL.http('/auth/v1/token?grant_type=password',{email:S.lgId,password:pw()})); S.view='home'; S.stack=[]; }catch(e){ return err(e); } await ouvrir(); },
    lgCreer:async()=>{ if(!mail()||pw().length<10) return toast('Adresse e-mail et mot de passe de 10 caractères au moins'); try{ await DL.http('/auth/v1/signup'+retour,{email:S.lgId,password:pw()}); S.lg=null; render(true); toast('Regarde tes e-mails pour confirmer ton adresse, puis connecte-toi'); }catch(e){ err(e); } },
    lgOubli:async()=>{ if(!mail()) return toast('Tape ton adresse e-mail'); try{ await DL.http('/auth/v1/recover'+retour,{email:S.lgId}); S.lg=null; render(true); toast('Si ce compte existe, un e-mail vient de partir'); }catch(e){ err(e); } },
    lgMdp:async()=>{ if(pw().length<10) return toast('10 caractères au moins'); try{ await DL.http('/auth/v1/user',{password:pw()},'PUT',await DL.jeton()); S.lg=null; toast('Mot de passe enregistré'); DL.pret()?render(true):await ouvrir(); }catch(e){ err(e); } },
    accept:id=>DL.action(()=>DL.rpc('repondre_intervention',{p_id:id,p_accepte:true}),()=>{ if(S.view!=='flow') go('flow',{did:id}); else render(true); toast('Intervention acceptée'); }),
    refuse:id=>DL.action(()=>DL.rpc('repondre_intervention',{p_id:id,p_accepte:false}),()=>toast('Intervention refusée : Dylan le verra dans l’appli')),
    react:()=>{ const id=S.did; DL.action(()=>DL.rpc('reactiver_intervention',{p_id:id}),()=>{ S.ftab='info'; render(true); toast('Intervention réactivée : Dylan est prévenu dans l’appli'); }); },
    setOn:v=>{ const on=v==='1'; if(on&&!dosSum(TECHS[0]).full){ go('soc'); return toast('Dossier incomplet : complète « Ma société » pour passer Dispo'); } DL.action(()=>DL.rpc('changer_disponibilite',{p_en_ligne:on}),()=>toast(on?'Tu es en ligne':'Tu es hors ligne')); },
    docAdd:k=>DL.action(()=>DL.rpc('deposer_document',{p_doc:k}),()=>toast('Signalé à Dylan : le fichier lui-même n’est pas encore envoyé par l’appli')),
    ctrOk:k=>{ if(!$('#ctr-ok').checked) return toast('Coche la case pour confirmer que tu as lu le document'); sheet(''); DL.action(()=>DL.rpc('signer_contrat',{p_contrat:k}),()=>toast('Accord enregistré')); },
    docOk:v=>doc(v,true,'Document validé'), docNo:v=>doc(v,false,'Document refusé : le serrurier doit le renvoyer'),
    tBlock:id=>{ const t=TECHS.find(x=>x.id===id), on=!t.actif; DL.action(()=>DL.rpc('regler_technicien',{p_id:id,p_actif:on,p_peut_modifier_prix:null}),()=>toast(t.nom+(on?' : accès rétabli':' : accès bloqué'))); },
    invite:()=>sheet(`<b class="h2" style="font-size:20px">Inviter un technicien</b><div class="small muted">Seule une adresse invitée peut créer un compte. L’appli n’envoie pas l’invitation : donne-lui le lien toi-même, il touchera « Première connexion ».</div><label class="field"><span>Prénom</span><input class="in" id="inv-nom"></label><label class="field"><span>Adresse e-mail</span><input class="in" id="inv-mail" type="email"></label><button class="btn" data-a="invOk">Autoriser cette adresse</button><button class="btn ghost" data-a="closeSheet">Annuler</button>`),
    invOk:()=>{ const p={p_email:$('#inv-mail').value,p_nom:$('#inv-nom').value}; DL.action(()=>DL.rpc('inviter_technicien',p),()=>{ sheet(''); toast('Adresse autorisée'); }); },
    invNon:m=>DL.action(()=>DL.rpc('annuler_invitation',{p_email:m}),()=>toast('Invitation annulée')), wipeOk:wipe });
  document.addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.id==='lg-pw'){ const b=$('#scr .btn'); if(b) b.click(); } });
  /* Retour d'un lien reçu par e-mail. */
  const h=new URLSearchParams(location.hash.slice(1)); if(location.hash) history.replaceState(null,'',location.pathname+location.search);
  if(h.get('access_token')&&['recovery','signup','invite'].includes(h.get('type'))){ DL.sess({access_token:h.get('access_token'),refresh_token:h.get('refresh_token'),expires_in:+h.get('expires_in')||3600}); if(h.get('type')!=='signup') S.lg='mdp'; }
  let mot=h.get('error_description')&&'Ce lien n’est plus valable : demande-en un nouveau'; try{ mot=mot||sessionStorage.getItem('dl-mot'); sessionStorage.removeItem('dl-mot'); }catch(e){}
  if(DL.connecte()&&S.lg!=='mdp') ouvrir(); else render(true); if(mot) toast(mot);
}
