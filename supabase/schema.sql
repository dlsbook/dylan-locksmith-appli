-- Dylan Locksmith · comptes, rôles et données partagées.
-- À coller une fois dans Supabase > SQL Editor. Peut être relancé sans perdre de données.
--
-- Principe : les tables sont dans le schéma « prive », que l'API de Supabase n'expose pas et sur lequel
-- personne n'a de droit. L'appli ne peut appeler que les fonctions du schéma « public » ci-dessous.
-- Chacune relit le rôle du compte dans la base à chaque appel : rien de ce qu'envoie le navigateur ne peut le changer.

create schema if not exists prive;
revoke all on schema prive from public, anon, authenticated;

-- ---------- Tables ----------
create table if not exists prive.profils (
  id uuid primary key references auth.users(id) on delete restrict,
  role text not null check (role in ('dylan','technicien')),
  nom text not null check (length(nom) between 1 and 60),
  actif boolean not null default true,
  peut_modifier_prix boolean not null default false,
  en_ligne boolean not null default false,
  dossier jsonb not null default '{"docs":{},"ctr":{}}',
  maj timestamptz not null default clock_timestamp());

-- Seules les adresses inscrites ici peuvent devenir un compte. Le rôle vient d'ici, jamais du formulaire d'inscription.
create table if not exists prive.invitations (
  email text primary key check (email = lower(email) and email like '%_@_%'),
  role text not null default 'technicien' check (role in ('dylan','technicien')),
  nom text not null check (length(nom) between 1 and 60),
  maj timestamptz not null default clock_timestamp());

create table if not exists prive.clients (
  id text primary key check (id ~ '^c[A-Za-z0-9]{1,40}$'),
  cree_par uuid not null references prive.profils(id),
  data jsonb not null,
  maj timestamptz not null default clock_timestamp());

create table if not exists prive.dossiers (
  id text primary key check (id ~ '^d[A-Za-z0-9]{1,40}$'),
  client_id text not null references prive.clients(id),
  tech text,                      -- 'dylan', l'identifiant d'un technicien, ou vide
  acc text check (acc in ('pending','ok')),
  dev_no text unique,
  fac_no text unique,
  data jsonb not null,
  media jsonb not null,           -- photos et signatures
  achats jsonb not null default '{}', -- prix d'achat par ligne : jamais envoyés à un technicien
  version integer not null default 1,
  cree timestamptz not null default clock_timestamp(),
  maj timestamptz not null default clock_timestamp());
create index if not exists dossiers_tech on prive.dossiers(tech);
create index if not exists dossiers_client on prive.dossiers(client_id);

-- vente : ce qu'un technicien peut lire. secret : prix d'achat, codes et prix du fournisseur.
create table if not exists prive.prix (
  seul boolean primary key default true check (seul),
  vente jsonb not null default '{"valid":{},"prices":{},"mine":[]}',
  secret jsonb not null default '{}',
  version integer not null default 0,
  maj timestamptz not null default clock_timestamp());
insert into prive.prix default values on conflict do nothing;

create table if not exists prive.compteurs (
  type text not null check (type in ('devis','facture')), annee integer not null, n integer not null,
  primary key (type, annee));

create table if not exists prive.alertes (
  id bigint generated always as identity primary key, dossier_id text not null references prive.dossiers(id) on delete cascade,
  texte text not null, at timestamptz not null default clock_timestamp());

create table if not exists prive.envois (
  id bigint generated always as identity primary key, dossier_id text not null references prive.dossiers(id) on delete cascade,
  par text not null, quoi text not null, dest text not null, at timestamptz not null default clock_timestamp());

-- Dernière modification, tous sujets confondus : permet aux téléphones de savoir s'il faut relire.
create table if not exists prive.repere (seul boolean primary key default true check (seul), n bigint not null default 0);
insert into prive.repere default values on conflict do nothing;

-- Tarifs TTC du site pour les ouvertures de porte (les mêmes que dans l'appli).
create table if not exists prive.tarifs (cle text, zone text, prix numeric, primary key (cle, zone, prix));
delete from prive.tarifs;
insert into prive.tarifs values
 ('claq-s','paris',110),('claq-s','paris',165),('claq-s','pc',175),('claq-s','gc',220),
 ('claq-b','paris',165),('claq-b','paris',190),('claq-b','pc',190),('claq-b','gc',250),
 ('cle-s','paris',220),('cle-s','pc',250),('cle-s','gc',250),
 ('cle-b','paris',250),('cle-b','pc',290),('cle-b','gc',290);

-- Deuxième barrière : même si un droit était ouvert par erreur sur une table, aucune ligne ne sortirait.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname='prive' loop
    execute format('alter table prive.%I enable row level security', t);
    execute format('revoke all on prive.%I from public, anon, authenticated', t);
  end loop; end $$;

create or replace function prive.toucher() returns trigger language plpgsql security definer set search_path='' as $$
begin update prive.repere set n=n+1; return null; end $$;
do $$ declare t text; begin
  foreach t in array array['profils','invitations','clients','dossiers','prix','alertes','envois'] loop
    execute format('create or replace trigger toucher after insert or update or delete on prive.%I for each statement execute function prive.toucher()', t);
  end loop; end $$;

-- ---------- Création des comptes ----------
-- Un compte n'obtient un profil que si son adresse est confirmée ET invitée. Sans profil, toutes les fonctions refusent.
create or replace function prive.creer_profil() returns trigger language plpgsql security definer set search_path='' as $$
declare i prive.invitations;
begin
  if new.email_confirmed_at is null then return new; end if;
  delete from prive.invitations where email=lower(new.email) returning * into i;
  if found then insert into prive.profils(id,role,nom) values (new.id,i.role,i.nom) on conflict (id) do nothing; end if;
  return new;
end $$;
create or replace trigger creer_profil after insert or update of email_confirmed_at on auth.users
  for each row execute function prive.creer_profil();

-- ---------- Contrôles ----------
create or replace function prive.compte() returns prive.profils language plpgsql stable security definer set search_path='' as $$
declare p prive.profils;
begin
  select * into p from prive.profils where id=(select auth.uid()) and actif;
  if not found then raise exception 'Compte inconnu ou bloqué' using errcode='42501'; end if;
  return p;
end $$;

create or replace function prive.exige_dylan() returns prive.profils language plpgsql stable security definer set search_path='' as $$
declare p prive.profils := prive.compte();
begin
  if p.role is distinct from 'dylan' then raise exception 'Réservé à Dylan' using errcode='42501'; end if;
  return p;
end $$;

create or replace function prive.exige_technicien() returns prive.profils language plpgsql stable security definer set search_path='' as $$
declare p prive.profils := prive.compte();
begin
  if p.role is distinct from 'technicien' then raise exception 'Réservé aux techniciens' using errcode='42501'; end if;
  return p;
end $$;

-- Ne garde que les champs prévus, et vérifie leur type : un champ inattendu est ignoré, une valeur du mauvais type est refusée.
-- n nombre, b vrai/faux, t texte, k mot-clé, d date, p photo du catalogue, i image prise sur place ; « a: » devant = liste.
create or replace function prive.type_ok(v jsonb, ty text) returns boolean language plpgsql immutable set search_path='' as $$
declare s text := v #>> '{}'; j text := jsonb_typeof(v);
begin
  if j='null' then return true; end if;
  if ty like 'a:%' then
    if j<>'array' or jsonb_array_length(v)>60 then return false; end if;
    return not exists(select 1 from jsonb_array_elements(v) x where jsonb_typeof(x)='null' or not prive.type_ok(x, substr(ty,3)));
  end if;
  return case ty
    when 'n' then j='number' and abs(s::numeric)<10000000
    when 'b' then j='boolean'
    when 't' then j='string' and length(s)<=5000
    when 'k' then j='string' and s ~ '^[A-Za-z0-9|_-]{0,80}$'
    when 'd' then j='string' and s ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$'
    when 'p' then j='string' and (s ~ '^cat/[A-Za-z0-9._-]{1,120}$' or (length(s)<=500 and s ~ '^https://[^\s<>"'']+$'))
    when 'i' then j='string' and length(s)<=1500000 and s ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$'
    else false end;
end $$;

create or replace function prive.filtrer(o jsonb, champs jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare r jsonb := '{}'; c record;
begin
  if o is null or jsonb_typeof(o)='null' then return null; end if;
  if jsonb_typeof(o)<>'object' then raise exception 'Donnée illisible' using errcode='22023'; end if;
  for c in select key, value #>> '{}' as ty from jsonb_each(champs) loop
    if o ? c.key then
      if not prive.type_ok(o->c.key, c.ty) then raise exception 'Valeur refusée : %', c.key using errcode='22023'; end if;
      r := r || jsonb_build_object(c.key, o->c.key);
    end if;
  end loop;
  return r;
end $$;

create or replace function prive.lignes(l jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare r jsonb := '[]'; x jsonb; y jsonb; vus text[] := '{}';
begin
  if jsonb_typeof(l) is distinct from 'array' or jsonb_array_length(l)>80 then raise exception 'Lignes illisibles' using errcode='22023'; end if;
  for x in select value from jsonb_array_elements(l) loop
    y := prive.filtrer(x, '{"lid":"k","kind":"k","key":"k","label":"t","detail":"t","qty":"n","pu":"n","ht":"n","tva":"n","rem":"n","role":"k","cat":"k","cyl":"b","noCyl":"b","over":"b","posed":"b","photo":"p","src":"k","pid":"k"}');
    if coalesce(y->>'lid','')='' or y->>'lid'=any(vus) then raise exception 'Ligne sans identifiant ou en double' using errcode='22023'; end if;
    if coalesce(y->>'kind','') not in ('presta','produit','libre') or coalesce(y->>'label','')=''
       or coalesce((y->>'qty')::numeric,0)<1 or coalesce((y->>'rem')::numeric,0) not between 0 and 100
       or coalesce((y->>'tva')::numeric,10) not in (0,5.5,10,20)
       or coalesce((y->>'ht')::numeric,0)<0 or coalesce((y->>'pu')::numeric,0)<0
    then raise exception 'Ligne de devis incorrecte' using errcode='22023'; end if;
    vus := vus || (y->>'lid'); r := r || jsonb_build_array(y);
  end loop;
  return r;
end $$;

create or replace function prive.zone(cp text) returns text language sql immutable set search_path='' as $$
  select case when left(cp,2)='75' then 'paris' when left(cp,2) in ('92','93','94') then 'pc' when left(cp,2) in ('77','78','91','95') then 'gc' end $$;

-- Prix de vente imposés : sans le droit donné par Dylan, un technicien ne peut mettre sur un devis que des prix fixés par Dylan.
create or replace function prive.controle_prix(neuves jsonb, anciennes jsonb, cp text) returns void language plpgsql stable security definer set search_path='' as $$
declare l jsonb; v jsonb; z text := prive.zone(cp); ok boolean; ht numeric; pu numeric;
begin
  select vente into v from prive.prix;
  for l in select value from jsonb_array_elements(neuves) loop
    ht := (l->>'ht')::numeric; pu := (l->>'pu')::numeric;
    ok := exists(select 1 from jsonb_array_elements(anciennes) o where o->>'lid'=l->>'lid' and o->>'kind'=l->>'kind'
        and (o->>'ht')::numeric is not distinct from ht and (o->>'pu')::numeric is not distinct from pu
        and coalesce((o->>'rem')::numeric,0)=coalesce((l->>'rem')::numeric,0));
    if not ok and coalesce((l->>'rem')::numeric,0)=0 then
      ok := case
        when ht is null and pu is null then true
        when l->>'kind'='presta' then ht is null and exists(select 1 from prive.tarifs t where t.cle=l->>'key' and t.prix=pu and (z is null or t.zone=z))
        when pu is not null then false
        when l->>'kind'='produit' then ht=(v->'valid'->(l->>'key')->>'prix')::numeric
        else ht=(v->'prices'->split_part(l->>'src','|',1)->>(nullif(split_part(l->>'src','|',2),'')::int))::numeric
          or ht=(v->'valid'->(l->>'pid')->>'prix')::numeric end;
    end if;
    if ok is not true then raise exception 'Prix de vente fixé par Dylan : cette ligne ne peut pas être changée' using errcode='42501'; end if;
  end loop;
end $$;

create or replace function prive.client_visible(p prive.profils, cid text) returns boolean language sql stable security definer set search_path='' as $$
  select p.role='dylan' and exists(select 1 from prive.clients where id=cid)
      or exists(select 1 from prive.clients where id=cid and cree_par=p.id)
      or exists(select 1 from prive.dossiers where client_id=cid and tech=p.id::text and acc='ok') $$;

create or replace function prive.termine(d prive.dossiers) returns boolean language sql immutable set search_path='' as $$
  select coalesce((d.data->>'sent')::boolean,false) and coalesce(jsonb_typeof(d.data->'pay'),'null')<>'null' and coalesce(jsonb_typeof(d.data->'react'),'null')='null' $$;

-- Le dossier tel que ce compte a le droit de le voir.
create or replace function prive.vue_dossier(p prive.profils, d prive.dossiers, entier boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb; vide jsonb := '{"sig1":null,"sig2":null,"avant":[],"apres":[]}';
begin
  if p.role='technicien' and d.acc is distinct from 'ok' then
    -- Proposition pas encore acceptée : juste de quoi répondre.
    return jsonb_build_object('id',d.id,'cid',d.client_id,'tech',d.tech,'acc',d.acc,'version',d.version,'lines','[]'::jsonb,'refused','[]'::jsonb,
      'motif',d.data->'motif','rdv',d.data->'rdv','zone',d.data->'zone','soir',d.data->'soir','step',1,'notes','','att','{"k":"","m":[]}'::jsonb,
      'obs','{"motifs":[],"trav":[],"txt":""}'::jsonb,'ac','{"on":false,"mode":"pct","val":30,"m":"Carte bancaire","paidAt":null,"paid":0}'::jsonb)||vide;
  end if;
  r := d.data || jsonb_build_object('id',d.id,'cid',d.client_id,'tech',d.tech,'acc',d.acc,'devNo',d.dev_no,'factNo',d.fac_no,'version',d.version);
  if entier or not prive.termine(d) then r := r || d.media; else r := r || vide || jsonb_build_object('leger',true,'sig1',coalesce(jsonb_typeof(d.media->'sig1'),'null')<>'null','sig2',coalesce(jsonb_typeof(d.media->'sig2'),'null')<>'null'); end if;
  if p.role='dylan' then
    r := jsonb_set(r,'{lines}',(select coalesce(jsonb_agg(case when d.achats ? (l->>'lid') then l||jsonb_build_object('achat',d.achats->(l->>'lid')) else l end order by o),'[]')
      from jsonb_array_elements(d.data->'lines') with ordinality x(l,o)));
  else r := r || '{"refused":[]}'; end if;
  return r;
end $$;

-- ---------- Fonctions appelées par l'appli : les deux rôles ----------
create or replace function public.repere() returns bigint language plpgsql stable security definer set search_path='' as $$
begin perform prive.compte(); return (select n from prive.repere); end $$;

create or replace function public.charger() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p prive.profils := prive.compte(); dy boolean := p.role='dylan'; x prive.prix;
begin
  select * into x from prive.prix;
  return jsonb_build_object(
    'repere',(select n from prive.repere),
    'moi',jsonb_build_object('id',p.id,'role',p.role,'nom',p.nom),
    'techs',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'nom',t.nom,'actif',t.actif,'canPrice',t.peut_modifier_prix,'online',t.en_ligne,'dos',t.dossier) order by t.nom,t.id),'[]')
       from prive.profils t where t.role='technicien' and (dy or t.id=p.id)),
    'clients',(select coalesce(jsonb_agg(case when dy or c.cree_par=p.id or exists(select 1 from prive.dossiers d where d.client_id=c.id and d.tech=p.id::text and d.acc='ok')
         then c.data else jsonb_build_object('type',c.data->'type','nom',c.data->'nom','adr',c.data->'adr','cp',c.data->'cp','ville',c.data->'ville','tel','','email','','src','') end
         || jsonb_build_object('id',c.id) order by c.maj desc),'[]')
       from prive.clients c where dy or c.cree_par=p.id or exists(select 1 from prive.dossiers d where d.client_id=c.id and d.tech=p.id::text)),
    'dossiers',(select coalesce(jsonb_agg(prive.vue_dossier(p,d,false) order by d.cree desc),'[]') from prive.dossiers d where dy or d.tech=p.id::text),
    'prix',case when dy then x.vente||jsonb_build_object('secret',x.secret,'version',x.version) else x.vente end)
  || case when dy then jsonb_build_object(
    'alertes',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'did',a.dossier_id,'txt',a.texte,'at',a.at) order by a.id desc),'[]') from prive.alertes a),
    'mails',(select coalesce(jsonb_agg(m),'[]') from (select jsonb_build_object('by',e.par,'cid',d.client_id,'what',e.quoi,'to',e.dest,'at',e.at) m from prive.envois e join prive.dossiers d on d.id=e.dossier_id order by e.id desc limit 300) s),
    'invitations',(select coalesce(jsonb_agg(jsonb_build_object('email',i.email,'nom',i.nom) order by i.nom),'[]') from prive.invitations i where i.role='technicien')) else '{}' end;
end $$;

create or replace function public.dossier_entier(p_id text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p prive.profils := prive.compte(); d prive.dossiers;
begin
  select * into d from prive.dossiers where id=p_id and (p.role='dylan' or tech=p.id::text);
  if not found then raise exception 'Dossier introuvable' using errcode='42501'; end if;
  return prive.vue_dossier(p,d,true);
end $$;

create or replace function public.enregistrer_client(p_client jsonb) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.compte(); i text := p_client->>'id'; c jsonb;
begin
  c := prive.filtrer(p_client,'{"type":"k","siret":"t","nom":"t","tel":"t","email":"t","adr":"t","cp":"t","ville":"t","src":"t","etage":"t","porte":"t","bat":"t","code":"t","inter":"t","adrF":"t","cpF":"t","villeF":"t"}');
  if coalesce(i,'')='' or coalesce(c->>'nom','')='' then raise exception 'Fiche client incomplète' using errcode='22023'; end if;
  insert into prive.clients(id,cree_par,data) values (i,p.id,c) on conflict (id) do nothing;
  if not found then
    if not prive.client_visible(p,i) then raise exception 'Client introuvable' using errcode='42501'; end if;
    update prive.clients set data=c, maj=clock_timestamp() where id=i;
  end if;
end $$;

create or replace function public.enregistrer_dossier(p_dossier jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.compte(); dy boolean := p.role='dylan'; i text := p_dossier->>'id'; cid text := p_dossier->>'cid';
  e prive.dossiers; neuf boolean; d jsonb; m jsonb; l jsonb; a jsonb := '{}'; v_tech text; v_acc text; cp text;
begin
  select * into e from prive.dossiers where id=i for update; neuf := not found;
  if not neuf and not dy then
    if e.tech is distinct from p.id::text or e.acc is distinct from 'ok' then raise exception 'Dossier introuvable' using errcode='42501'; end if;
    if prive.termine(e) then raise exception 'Intervention terminée : réactive-la pour la modifier' using errcode='42501'; end if;
  end if;
  if not neuf and (p_dossier->>'version')::integer is distinct from e.version then raise exception 'Modifié sur un autre appareil' using errcode='40001'; end if;
  if cid is null or not ((not neuf and e.client_id=cid) or prive.client_visible(p,cid)) then raise exception 'Client introuvable' using errcode='42501'; end if;

  d := prive.filtrer(p_dossier,'{"zone":"k","soir":"b","devAt":"d","devSent":"d","sig1At":"d","sig2At":"d","notes":"t","factAt":"d","sent":"b","step":"n","urg":"b","recu":"b","started":"d","tvaRed":"b","motif":"t","rdv":"d","noPhoto":"b","later":"b","terms":"n","avisAt":"d","refused":"a:k"}');
  l := prive.lignes(p_dossier->'lines');
  d := d || jsonb_build_object('lines',l,
    'pay',prive.filtrer(p_dossier->'pay','{"m":"t","at":"d"}'),
    'wait',prive.filtrer(p_dossier->'wait','{"terms":"n","due":"d","rel":"a:d"}'),
    'react',prive.filtrer(p_dossier->'react','{"at":"d","by":"t"}'),
    'ac',coalesce(prive.filtrer(p_dossier->'ac','{"on":"b","mode":"k","val":"n","m":"t","paidAt":"d","paid":"n","touched":"b"}'),'{"on":false,"mode":"pct","val":30,"m":"Carte bancaire","paidAt":null,"paid":0}'),
    'obs',coalesce(prive.filtrer(p_dossier->'obs','{"motifs":"a:k","trav":"a:n","txt":"t","etat":"t","v2":"n"}'),'{"motifs":[],"trav":[],"txt":""}'),
    'att',coalesce(prive.filtrer(p_dossier->'att','{"k":"k","m":"a:n","at":"d","auto":"b"}'),'{"k":"","m":[]}'));
  if jsonb_typeof(p_dossier->'att'->'obs')='object' then
    d := jsonb_set(d,'{att,obs}',prive.filtrer(p_dossier->'att'->'obs','{"motifs":"a:k","trav":"a:n","txt":"t","etat":"t","v2":"n"}'));
  end if;
  if coalesce(p_dossier->>'leger','')='true' and not neuf then m := e.media;
  else m := '{"sig1":null,"sig2":null,"avant":[],"apres":[]}'::jsonb || prive.filtrer(p_dossier,'{"sig1":"i","sig2":"i","avant":"a:i","apres":"a:i"}'); end if;
  if jsonb_array_length(m->'avant')+jsonb_array_length(m->'apres')>30 then raise exception 'Trop de photos' using errcode='22023'; end if;

  if not neuf then
    -- Un devis signé est figé tant que la signature est là ; une facture émise fige le devis pour toujours, pour les deux rôles.
    if l is distinct from e.data->'lines' and (e.fac_no is not null or (coalesce(jsonb_typeof(e.media->'sig1'),'null')<>'null' and m->'sig1' = e.media->'sig1'))
      then raise exception 'Devis signé ou facturé : les lignes ne changent plus' using errcode='42501'; end if;
    if e.fac_no is not null and (m->'sig1' is distinct from e.media->'sig1' or cid<>e.client_id)
      then raise exception 'Facture émise : le devis ne change plus' using errcode='42501'; end if;
    if e.dev_no is not null and cid<>e.client_id then raise exception 'Devis déjà émis pour ce client' using errcode='42501'; end if;
  end if;

  if dy then
    v_tech := p_dossier->>'tech'; v_acc := p_dossier->>'acc';
    if v_tech is null then v_acc := null; elsif v_tech='dylan' then v_acc := 'ok';
    elsif not exists(select 1 from prive.profils where id::text=v_tech and role='technicien' and (actif or v_tech=e.tech)) then raise exception 'Technicien inconnu ou bloqué' using errcode='22023'; 
    else v_acc := coalesce(v_acc,'pending'); end if;
    select coalesce(jsonb_object_agg(x->>'lid',x->'achat'),'{}') into a from jsonb_array_elements(p_dossier->'lines') x where jsonb_typeof(x->'achat')='number';
  else
    -- Ce qu'un technicien envoie sur l'attribution, les refus et la réactivation est ignoré.
    v_tech := p.id::text; v_acc := 'ok';
    d := d || jsonb_build_object('refused',coalesce(e.data->'refused','[]'::jsonb),'react',e.data->'react');
    if not neuf then
      a := e.achats;
      if coalesce(jsonb_typeof(e.data->'pay'),'null')<>'null' then d := d || jsonb_build_object('pay',e.data->'pay'); end if;
      if coalesce(jsonb_typeof(e.data->'ac'->'paidAt'),'null')<>'null' then d := d || jsonb_build_object('ac',e.data->'ac'); end if;
    end if;
    if not p.peut_modifier_prix then
      select data->>'cp' into cp from prive.clients where id=cid;
      perform prive.controle_prix(l,coalesce(e.data->'lines','[]'::jsonb),cp);
    end if;
  end if;

  if neuf then
    insert into prive.dossiers(id,client_id,tech,acc,data,media,achats) values (i,cid,v_tech,v_acc,d,m,a);
    return 1;
  end if;
  update prive.dossiers set client_id=cid,tech=v_tech,acc=v_acc,data=d,media=m,achats=a,version=version+1,maj=clock_timestamp() where id=i;
  return e.version+1;
end $$;

-- Numéros de devis et de facture : à la suite et sans trou, donnés par la base et non par le téléphone.
create or replace function public.attribuer_numero(p_id text, p_type text) returns jsonb language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.compte(); d prive.dossiers; k integer; an integer := extract(year from now() at time zone 'Europe/Paris'); no text;
begin
  if p_type is null or p_type not in ('devis','facture') then raise exception 'Type inconnu' using errcode='22023'; end if;
  select * into d from prive.dossiers where id=p_id and (p.role='dylan' or (tech=p.id::text and acc='ok')) for update;
  if not found then raise exception 'Dossier introuvable' using errcode='42501'; end if;
  no := case p_type when 'devis' then d.dev_no else d.fac_no end;
  if no is not null then return jsonb_build_object('no',no,'version',d.version); end if;
  if jsonb_array_length(d.data->'lines')=0 or exists(select 1 from jsonb_array_elements(d.data->'lines') l where (l->>'ht') is null and (l->>'pu') is null)
    then raise exception 'Il manque un prix sur le devis' using errcode='22023'; end if;
  if p_type='facture' and (d.dev_no is null or coalesce(jsonb_typeof(d.media->'sig1'),'null')='null') then raise exception 'Le devis doit d''abord être signé' using errcode='22023'; end if;
  insert into prive.compteurs as c values (p_type,an,1) on conflict (type,annee) do update set n=c.n+1 returning n into k;
  no := case p_type when 'devis' then 'D-' else 'F-' end||an||'-'||lpad(k::text,greatest(4,length(k::text)),'0');
  update prive.dossiers set dev_no=case when p_type='devis' then no else dev_no end, fac_no=case when p_type='facture' then no else fac_no end, version=version+1, maj=clock_timestamp() where id=p_id;
  return jsonb_build_object('no',no,'version',d.version+1);
end $$;

create or replace function public.noter_envoi(p_id text, p_quoi text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.compte(); d prive.dossiers;
begin
  select * into d from prive.dossiers where id=p_id and (p.role='dylan' or (tech=p.id::text and acc='ok'));
  if not found then raise exception 'Dossier introuvable' using errcode='42501'; end if;
  insert into prive.envois(dossier_id,par,quoi,dest) values (p_id,p.nom,left(coalesce(p_quoi,''),200),coalesce((select data->>'email' from prive.clients where id=d.client_id),''));
end $$;

-- ---------- Fonctions des techniciens, chacune limitée à son propre compte ----------
create or replace function public.repondre_intervention(p_id text, p_accepte boolean) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_technicien();
begin
  if p_accepte then update prive.dossiers set acc='ok',version=version+1,maj=clock_timestamp() where id=p_id and tech=p.id::text and acc='pending';
  else update prive.dossiers set tech=null,acc=null,data=jsonb_set(data,'{refused}',coalesce(nullif(data->'refused','null'),'[]')||to_jsonb(p.id::text)),version=version+1,maj=clock_timestamp() where id=p_id and tech=p.id::text and acc='pending'; end if;
  if not found then raise exception 'Cette intervention ne t''est plus proposée' using errcode='42501'; end if;
end $$;

create or replace function public.reactiver_intervention(p_id text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_technicien(); d prive.dossiers;
begin
  select * into d from prive.dossiers where id=p_id and tech=p.id::text and acc='ok' for update;
  if not found or not prive.termine(d) then raise exception 'Dossier introuvable' using errcode='42501'; end if;
  update prive.dossiers set data=data||jsonb_build_object('react',jsonb_build_object('at',to_char(now() at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'by',p.nom)),version=version+1,maj=clock_timestamp() where id=p_id;
  insert into prive.alertes(dossier_id,texte) values (p_id,p.nom||' a réactivé l’intervention de '||(select data->>'nom' from prive.clients where id=d.client_id));
end $$;

create or replace function public.changer_disponibilite(p_en_ligne boolean) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_technicien();
begin update prive.profils set en_ligne=coalesce(p_en_ligne,false),maj=clock_timestamp() where id=p.id; end $$;

create or replace function public.deposer_document(p_doc text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_technicien();
begin
  if p_doc is null or p_doc not in ('cni','kbis','rib','urssaf','rc') then raise exception 'Document inconnu' using errcode='22023'; end if;
  if p.dossier->'docs'->>p_doc='ok' then return; end if;
  update prive.profils set dossier=jsonb_set(dossier,array['docs',p_doc],'"wait"'),maj=clock_timestamp() where id=p.id;
end $$;

create or replace function public.signer_contrat(p_contrat text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_technicien();
begin
  if p_contrat is null or p_contrat not in ('st','charte') then raise exception 'Contrat inconnu' using errcode='22023'; end if;
  if p.dossier->'ctr' ? p_contrat then return; end if;
  update prive.profils set dossier=jsonb_set(dossier,array['ctr',p_contrat],to_jsonb(to_char(now() at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),maj=clock_timestamp() where id=p.id;
end $$;

-- ---------- Fonctions réservées à Dylan ----------
create or replace function public.enregistrer_prix(p_vente jsonb, p_secret jsonb, p_version integer) returns integer language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan(); v integer;
begin
  if jsonb_typeof(p_vente) is distinct from 'object' or jsonb_typeof(p_secret) is distinct from 'object' or length(p_vente::text)+length(p_secret::text)>5000000 then raise exception 'Prix illisibles' using errcode='22023'; end if;
  -- Filet de sécurité : un prix d'achat glissé par erreur dans la partie visible des techniciens est refusé.
  if p_vente::text ~ '"(achat|chrono|pro|sup)"\s*:' then raise exception 'Un prix d''achat ne peut pas être partagé avec les techniciens' using errcode='22023'; end if;
  update prive.prix set vente=p_vente,secret=p_secret,version=version+1,maj=clock_timestamp() where version=p_version returning version into v;
  if v is null then raise exception 'Modifié sur un autre appareil' using errcode='40001'; end if;
  return v;
end $$;

create or replace function public.supprimer_brouillon(p_id text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan();
begin
  delete from prive.dossiers where id=p_id and dev_no is null and fac_no is null and jsonb_array_length(data->'lines')=0;
  if not found then raise exception 'Seul un dossier vide peut être supprimé' using errcode='22023'; end if;
end $$;

create or replace function public.inviter_technicien(p_email text, p_nom text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan(); m text := lower(trim(p_email));
begin
  if m is null or m !~ '^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$' or coalesce(trim(p_nom),'')='' then raise exception 'Prénom et adresse e-mail nécessaires' using errcode='22023'; end if;
  if exists(select 1 from prive.profils f join auth.users u on u.id=f.id where lower(u.email)=m) then raise exception 'Cette adresse a déjà un compte' using errcode='22023'; end if;
  insert into prive.invitations(email,nom) values (m,trim(p_nom)) on conflict (email) do update set nom=excluded.nom,maj=clock_timestamp() where invitations.role='technicien';
end $$;

create or replace function public.annuler_invitation(p_email text) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan();
begin delete from prive.invitations where email=lower(trim(p_email)) and role='technicien'; end $$;

create or replace function public.regler_technicien(p_id uuid, p_actif boolean, p_peut_modifier_prix boolean) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan();
begin
  update prive.profils set actif=coalesce(p_actif,actif),peut_modifier_prix=coalesce(p_peut_modifier_prix,peut_modifier_prix),en_ligne=en_ligne and coalesce(p_actif,actif),maj=clock_timestamp() where id=p_id and role='technicien';
  if not found then raise exception 'Technicien inconnu' using errcode='22023'; end if;
end $$;

create or replace function public.valider_document(p_id uuid, p_doc text, p_ok boolean) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan();
begin
  if p_doc is null or p_doc not in ('cni','kbis','rib','urssaf','rc') then raise exception 'Document inconnu' using errcode='22023'; end if;
  update prive.profils set dossier=jsonb_set(dossier,array['docs',p_doc],case when p_ok then '"ok"'::jsonb else '"no"' end),maj=clock_timestamp() where id=p_id and role='technicien';
  if not found then raise exception 'Technicien inconnu' using errcode='22023'; end if;
end $$;

create or replace function public.effacer_alerte(p_id bigint) returns void language plpgsql security definer set search_path='' as $$
declare p prive.profils := prive.exige_dylan();
begin delete from prive.alertes where id=p_id; end $$;

-- ---------- Droits ----------
-- Supabase ouvre par défaut les nouvelles fonctions à tout le monde : on referme, puis on ouvre aux seules personnes connectées.
revoke all on all functions in schema prive from public, anon, authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in
   ('repere','charger','dossier_entier','enregistrer_client','enregistrer_dossier','attribuer_numero','noter_envoi','repondre_intervention','reactiver_intervention','changer_disponibilite','deposer_document','signer_contrat',
    'enregistrer_prix','supprimer_brouillon','inviter_technicien','annuler_invitation','regler_technicien','valider_document','effacer_alerte') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop; end $$;
notify pgrst, 'reload schema';
