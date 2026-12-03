create table if not exists claim_state (
  id integer primary key check (id = 1),
  holder_name text,
  claimed_at timestamptz,
  expires_at timestamptz
);

insert into claim_state (id, holder_name, claimed_at, expires_at)
values (1, null, null, null)
on conflict (id) do nothing;

create table if not exists holds (
  id bigserial primary key,
  holder_name text not null,
  hold_ms integer not null check (hold_ms > 0),
  claimed_at timestamptz not null,
  ended_at timestamptz not null default now()
);

create index if not exists holds_hold_ms_idx on holds (hold_ms desc, ended_at desc);
create index if not exists holds_holder_name_idx on holds (holder_name);
