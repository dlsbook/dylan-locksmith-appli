-- Ce que Supabase fournit d'origine, réduit à ce dont l'appli se sert. Pour les tests seulement.
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if not exists(select 1 from pg_roles where rolname=r) then execute format('create role %I nologin',r); end if;
  end loop; end $$;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text, email_confirmed_at timestamptz, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated;
-- Comme sur Supabase : tout nouvel objet de « public » est ouvert par défaut. schema.sql doit refermer lui-même.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
