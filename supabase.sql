create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  bio text not null default '',
  avatar_url text not null default '',
  rank_points int not null default 0,
  wins int not null default 0,
  losses int not null default 0,
  kills int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "perfiles visibles" on public.profiles for select using (true);
create policy "editar perfil propio" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

revoke update on public.profiles from authenticated, anon;
grant update (username, bio, avatar_url) on public.profiles to authenticated;

create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
declare base text := coalesce(nullif(new.raw_user_meta_data->>'username', ''), split_part(new.email, '@', 1));
begin
  begin
    insert into public.profiles (id, username) values (new.id, base);
  exception when unique_violation then
    insert into public.profiles (id, username) values (new.id, left(base, 10) || floor(random() * 9000 + 1000)::int);
  end;
  return new;
end $$;

create trigger al_registrar after insert on auth.users
for each row execute function public.crear_perfil();

insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true);

create policy "fotos visibles" on storage.objects for select using (bucket_id = 'avatars');
create policy "subir foto propia" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "cambiar foto propia" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
