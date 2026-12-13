alter table public.tradingview_events
  add column if not exists user_id uuid references auth.users (id) on delete cascade;

alter table public.tradingview_events
  drop constraint if exists tradingview_events_event_key_key;
create unique index if not exists tradingview_events_user_event_key_idx
  on public.tradingview_events (user_id, event_key);

alter table public.tradingview_events enable row level security;
create policy "Users can read their own TradingView events"
  on public.tradingview_events for select
  to authenticated
  using ((select auth.uid()) = user_id);
revoke all on public.tradingview_events from anon, authenticated;
grant all on public.tradingview_events to service_role;

create table if not exists public.tradingview_webhook_secrets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  secret_hash text not null unique,
  created_at timestamptz not null default now()
);

alter table public.tradingview_webhook_secrets enable row level security;
revoke all on public.tradingview_webhook_secrets from anon, authenticated;
grant all on public.tradingview_webhook_secrets to service_role;
