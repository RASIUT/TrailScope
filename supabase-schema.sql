create table if not exists public.research_logs (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    client_created_at timestamptz,
    event_type text not null,
    session_id text,
    consent text,
    precise_location jsonb,
    user_latitude double precision,
    user_longitude double precision,
    location_accuracy_meters double precision,
    user_address text,
    search_term text,
    details jsonb not null default '{}'::jsonb,
    user_agent text
);

alter table public.research_logs
    add column if not exists user_latitude double precision,
    add column if not exists user_longitude double precision,
    add column if not exists location_accuracy_meters double precision,
    add column if not exists user_address text,
    add column if not exists search_term text;

create index if not exists research_logs_created_at_idx
    on public.research_logs (created_at desc);

create index if not exists research_logs_event_type_idx
    on public.research_logs (event_type);

create index if not exists research_logs_search_term_idx
    on public.research_logs (search_term);

create index if not exists research_logs_user_location_idx
    on public.research_logs (user_latitude, user_longitude);

create index if not exists research_logs_details_gin_idx
    on public.research_logs using gin (details);
