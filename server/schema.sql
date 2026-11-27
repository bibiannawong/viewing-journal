-- Viewing Journal schema (PostgreSQL 13+). Safe to run repeatedly.
-- Every user-owned row carries user_id, and child rows reference (id, user_id)
-- pairs so the database itself refuses cross-account links.

create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  password_hash text not null,
  created_at    timestamptz not null default now()
);

create table if not exists sessions (
  token_hash  text primary key,
  user_id     uuid not null references users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  user_agent  text
);
create index if not exists sessions_user_idx on sessions(user_id);

-- A user's saved copy of a catalogue title (snapshot + their own credit edits).
create table if not exists titles (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  source       text not null check (source in ('tmdb','tvmaze','wikidata','manual')),
  source_id    text not null,
  media_type   text not null check (media_type in ('movie','tv')),
  name         text not null,
  year         int,
  poster_url   text,
  backdrop_url text,
  overview     text,
  runtime      int,
  genres       text[] not null default '{}',
  credits      jsonb  not null default '[]'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (user_id, source, source_id),
  unique (id, user_id)
);
create index if not exists titles_user_idx on titles(user_id);

create table if not exists watches (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  title_id      uuid not null,
  season        int,
  episode       int,
  episode_name  text,
  watched_on    date not null,
  watched_time  time,
  runtime       int check (runtime is null or runtime between 0 and 2000),
  rating        smallint check (rating is null or rating between 1 and 10),
  notes         text,
  is_rewatch    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (title_id, user_id) references titles(id, user_id) on delete cascade
);
create index if not exists watches_user_date_idx on watches(user_id, watched_on desc);
create index if not exists watches_title_idx on watches(title_id);

create table if not exists lists (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  name          text not null,
  is_watchlist  boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (user_id, name),
  unique (id, user_id)
);
create unique index if not exists lists_one_watchlist on lists(user_id) where is_watchlist;

create table if not exists list_items (
  list_id   uuid not null,
  title_id  uuid not null,
  user_id   uuid not null references users(id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (list_id, title_id),
  foreign key (list_id, user_id)  references lists(id, user_id)  on delete cascade,
  foreign key (title_id, user_id) references titles(id, user_id) on delete cascade
);

-- Times imported from other apps that are placeholders (e.g. broadcast times) rather than when you watched.
alter table watches add column if not exists time_estimated boolean not null default false;

-- Original-language title (e.g. 無間道 for Infernal Affairs), when it differs from the English one.
alter table titles add column if not exists original_name text;
-- Shows the user has stopped following: left out of Up next and the schedule.
alter table titles add column if not exists hide_upnext boolean not null default false;
-- When the user last exported a backup (for the reminder).
alter table users add column if not exists last_export_at timestamptz;
