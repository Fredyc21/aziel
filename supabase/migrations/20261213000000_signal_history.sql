create table if not exists public.signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  symbol text not null default 'BTC-USD' check (symbol = 'BTC-USD'),
  timeframe text not null check (timeframe in ('1m', '5m', '15m')),
  direction text not null check (direction in ('buy', 'sell')),
  source_candle_time timestamptz not null,
  reference_price numeric not null check (reference_price > 0),
  expiry_candle_time timestamptz not null,
  result text not null default 'pending' check (result in ('pending', 'win', 'loss', 'unverified')),
  evaluated_price numeric check (evaluated_price > 0),
  evaluated_candle_time timestamptz,
  created_at timestamptz not null default now(),
  check (expiry_candle_time = source_candle_time + case timeframe
    when '1m' then interval '5 minutes'
    when '5m' then interval '25 minutes'
    when '15m' then interval '75 minutes'
  end),
  check (
    (result = 'pending' and evaluated_price is null and evaluated_candle_time is null) or
    (result in ('win', 'loss') and evaluated_price is not null and evaluated_candle_time = expiry_candle_time) or
    (result = 'unverified' and evaluated_price is null and evaluated_candle_time is null)
  ),
  unique (user_id, timeframe, source_candle_time)
);

create index if not exists signals_user_created_idx
  on public.signals (user_id, created_at desc);
create index if not exists signals_pending_expiry_idx
  on public.signals (user_id, expiry_candle_time)
  where result = 'pending';

alter table public.signals enable row level security;

create policy "Users can read their own signals"
  on public.signals for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.signals from anon, authenticated;
grant select on public.signals to authenticated;
grant all on public.signals to service_role;

create table if not exists public.tradingview_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  symbol text not null check (symbol = 'BTC-USD'),
  timeframe text not null check (timeframe in ('1m', '5m', '15m')),
  action text not null check (action in ('buy', 'sell')),
  price numeric not null check (price > 0),
  source_time timestamptz not null,
  received_at timestamptz not null default now()
);

alter table public.tradingview_events enable row level security;
revoke all on public.tradingview_events from anon, authenticated;
grant all on public.tradingview_events to service_role;
