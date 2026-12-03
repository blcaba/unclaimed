alter table claim_state
  add column if not exists is_permanent boolean not null default false;
