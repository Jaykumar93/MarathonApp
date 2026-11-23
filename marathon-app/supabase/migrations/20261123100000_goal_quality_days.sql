-- Choose your quality-run days (docs/plan/implementation/10-readiness-based-planning.md, section 3k).
--
-- Like the long-run day, the runner can now pick which of their run days hold the quality (tempo or
-- interval) runs; the rest are easy runs. quality_days stores that choice so "Edit plan" and later
-- regenerations keep it. Nullable and additive: goals made before this keep null and are shown with the
-- days the engine would have chosen. No RLS or grant change is needed (table-level grant and "own rows"
-- policies cover new columns). NOT applied by the app - run `supabase db push`. Until then
-- lib/data/goals.ts saves goals without it.

alter table public.goals
  add column quality_days text[] check (
    quality_days is null or (
      cardinality(quality_days) between 1 and 3
      and quality_days <@ array['mon','tue','wed','thu','fri','sat','sun']::text[]
    )
  );

comment on column public.goals.quality_days is 'The weekdays the runner chose for quality (tempo or interval) runs, a subset of run_days that excludes long_run_day. Null means the engine places them itself.';
