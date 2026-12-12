-- شغّل هذا الملف في Supabase: SQL Editor > New query > Run

-- جدول التبرعات
create table if not exists public.donations (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  donor_name    text not null,
  donation_type text not null,
  phone         text not null,
  amount        numeric(12,2) not null check (amount > 0),
  status        text not null check (status in ('sent','failed')),
  message_id    text,
  error         text
);

-- أنواع التبرع (تظهر في القائمة المنسدلة بالتطبيق)
create table if not exists public.donation_types (
  id     bigint generated always as identity primary key,
  name   text not null unique,
  sort   int  not null default 0,
  active boolean not null default true
);

insert into public.donation_types (name, sort) values
  ('سقيا ماء', 1), ('كفالة يتيم', 2), ('إفطار صائم', 3), ('بناء مسجد', 4), ('صدقة عامة', 5)
on conflict (name) do nothing;

-- الأمان: التطبيق (بمفتاح anon) يستطيع إضافة تبرع وقراءة الأنواع فقط،
-- ولا يستطيع قراءة أو تعديل أو حذف التبرعات. تراها أنت من لوحة Supabase.
alter table public.donations      enable row level security;
alter table public.donation_types enable row level security;

grant insert on public.donations to anon;
grant select on public.donation_types to anon;

drop policy if exists "app inserts donations" on public.donations;
create policy "app inserts donations" on public.donations
  for insert to anon with check (true);

drop policy if exists "app reads active types" on public.donation_types;
create policy "app reads active types" on public.donation_types
  for select to anon using (active);

-- ملخص جاهز للتقارير (يظهر في لوحة Supabase)
create or replace view public.donations_summary
with (security_invoker = true) as
select donation_type,
       count(*)                                   as donations_count,
       sum(amount)                                as total_amount,
       count(*) filter (where status = 'failed')  as failed_messages
from public.donations
group by donation_type;
