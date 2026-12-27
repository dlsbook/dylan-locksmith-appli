/* Mise à jour : l'appli vérifie s'il existe une nouvelle version à l'ouverture et à chaque retour au premier plan. Comme tout est gardé sur l'appareil, elle se recharge toute seule, sauf si une fenêtre de saisie est ouverte : dans ce cas un bandeau le propose. */
if('serviceWorker' in navigator){ const had=!!navigator.serviceWorker.controller; let reg;
  const busy=()=>!!document.querySelector('#sheet .sheet,#present .present')||(document.activeElement&&/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName))||(EN_LIGNE&&DL.enAttente());
  const go=()=>{ if(!EN_LIGNE) try{ localStorage.setItem(STORE,snapshot()); }catch(e){} location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange',()=>{ if(!had) return; if(!busy()) return go(); if(document.getElementById('upd')) return;
    const b=document.createElement('button'); b.id='upd'; b.textContent='Nouvelle version prête · toucher pour mettre à jour';
    b.style.cssText='position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 8px);z-index:99;border:0;border-radius:999px;background:#140E33;color:#fff;font:600 13px -apple-system,BlinkMacSystemFont,sans-serif;padding:10px 16px;box-shadow:0 6px 20px rgba(20,14,51,.3);max-width:92%';
    b.onclick=go; document.body.appendChild(b); });
  window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').then(r=>{ reg=r; r.update(); }).catch(()=>{}));
  document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible'&&reg) reg.update().catch(()=>{}); }); }
