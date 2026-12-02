-- Screen round S1-2 (2 Dec 2026, TA260032: a blend of API-PCM lots retesting Sep-Nov 2028 into the new grade code
-- API-PCMK got a retest date of 30 Nov 2029): TA-25 also takes the lots of a formula line the master marks as a
-- finished API whose retest date carries (carriesRetest: a blend or a reprocessing into another grade code), not only
-- lots of the API itself: the retest date is never later than the earliest retest or expiry date of those lots
-- (shared/engine/stock.ts retestOf). A line without the mark (a key starting material, a crude intermediate) does not
-- cap it (ICH Q7), so no master without the mark gives another date than 0041. Every column as 0041, in the same
-- order (create or replace keeps the grants the platform's set_link gave).

do $$
declare
  rep text := case when current_schema() = 'public' then 'report' else current_schema() || '_report' end;
begin
  perform set_config('search_path', format('%I, %I', rep, current_schema()), true);
end $$;

create or replace view output_lot_v1 with (security_barrier) as
-- The API (or the intermediate for stores) of each batch.
select b.batch_no as lot_number, case when (v.doc->'header'->>'intermediate')::boolean then 'intermediate' else 'api' end as kind,
  v.doc->'header'->>'productCode' as material_code, v.doc->'header'->>'productItemId' as material_master_id,
  p.net as quantity, 'kg'::text as unit, p.containers, f.manufactured_on,
  least((date_trunc('month', f.manufactured_on) + make_interval(months => (v.doc->'header'->>'retestMonths')::int))::date - 1, api.until) as retest_on,
  f.released, f.released_at, b.batch_no as batch_number, now() as read_at, f.data_as_of,
  (select x.payload->>'reportNo' from batch_events x where x.batch_id = b.id and x.kind = 'qc_approved' order by x.id desc limit 1) as coa_number
from batches b
join master_versions v on v.id = b.master_version_id
join batch_fact_v1 f on f.batch_number = b.batch_no
-- The containers filled (container-fill rounds and the part-filled last container, done): their net weights as last recorded.
left join lateral (
  select round(sum((c.r->'net'->>'value')::numeric), 3) as net, count(*)::int as containers from (
    select (select y.payload->'results' from step_events y where y.batch_id = b.id and y.stage = r.stage and y.sub = r.sub and y.step = r.step
              and y.round = r.round and y.payload->'results' ? 'net' order by y.id desc limit 1) as r
    from (select distinct x.stage, x.sub, x.step, x.round from step_events x where x.batch_id = b.id and x.kind = 'done') r
    where v.doc->'stages'->r.stage->'steps'->r.step->'block'->>'id' in ('container-fill', 'container-fill-last')
      and (select case when (select z.kind from step_events z where z.batch_id = b.id and z.stage = r.stage and z.sub = r.sub and z.step = r.step
      and z.round = r.round and z.kind in ('done', 'sent_back') order by z.id desc limit 1) = 'done'
    then (select coalesce(jsonb_object_agg(q.k, q.val), '{}') from (
      select distinct on (x.key) x.key as k, x.value as val from step_events y cross join lateral jsonb_each(y.payload->'values') x
      where y.batch_id = b.id and y.stage = r.stage and y.sub = r.sub and y.step = r.step and y.round = r.round and y.payload ? 'values'
      order by x.key, y.id desc) q) end) is not null
  ) c where (c.r->'net'->>'ok')::boolean
) p on true
-- TA-25: the earliest retest or expiry date of the lots of this API, or of a line marked carriesRetest, used in the
-- batch (a blend, a reprocessing).
left join lateral (
  select min((x.payload->'values'->>'lot.expiry')::date) as until
  from step_events x
  join lateral (select z.value->>'formula' as k from jsonb_each(v.doc->'stages'->x.stage->'steps'->x.step->'settings') z
                where jsonb_typeof(z.value) = 'object' and z.value ? 'formula' limit 1) fl on true
  join lateral (select l from jsonb_array_elements(v.doc->'formula') l where l->>'key' = fl.k) line on true
  where x.batch_id = b.id and x.payload->'values' ? 'lot.expiry'
    and (line.l->>'materialItemId' = v.doc->'header'->>'productItemId' or line.l->>'carriesRetest' = 'true')
    and (x.payload->'values'->>'lot.expiry') ~ '^\d{4}-\d{2}-\d{2}$'
) api on true
union all
-- TA-24: each solvent sent to recovery, as a lot of the recovered material its formula line names.
select b.batch_no || '-R' || row_number() over (partition by b.id order by r.stage, r.sub, r.step, r.round) as lot_number, 'recovered solvent' as kind,
  line.l->'recovered'->>'code' as material_code, line.l->'recovered'->>'materialItemId' as material_master_id,
  (vals.v->'toRecovery'->>'value')::numeric as quantity, vals.v->'toRecovery'->>'unit' as unit,
  nullif(vals.v->'recoveryContainers'->>'value', '')::numeric::int as containers,
  (r.done_at at time zone 'Asia/Kolkata')::date as manufactured_on, null::date as retest_on,
  false as released, null::timestamptz as released_at, b.batch_no as batch_number, now() as read_at, r.done_at as data_as_of,
  null::text as coa_number
from batches b
join master_versions v on v.id = b.master_version_id
join lateral (
  select x.stage, x.sub, x.step, x.round, max(x.at) as done_at from step_events x where x.batch_id = b.id and x.kind = 'done'
  group by x.stage, x.sub, x.step, x.round
) r on true
cross join lateral (select (select case when (select z.kind from step_events z where z.batch_id = b.id and z.stage = r.stage and z.sub = r.sub and z.step = r.step
      and z.round = r.round and z.kind in ('done', 'sent_back') order by z.id desc limit 1) = 'done'
    then (select coalesce(jsonb_object_agg(q.k, q.val), '{}') from (
      select distinct on (x.key) x.key as k, x.value as val from step_events y cross join lateral jsonb_each(y.payload->'values') x
      where y.batch_id = b.id and y.stage = r.stage and y.sub = r.sub and y.step = r.step and y.round = r.round and y.payload ? 'values'
      order by x.key, y.id desc) q) end) as v) vals
join lateral (select l from jsonb_array_elements(v.doc->'formula') l
              where l->>'key' = v.doc->'stages'->r.stage->'steps'->r.step->'settings'->'solvent'->>'formula' and l ? 'recovered') line on true
where vals.v is not null and (vals.v->'toRecovery'->>'value')::numeric > 0;

reset search_path;
