# TrueBatch API: design decisions

Owner decisions of 15 November 2026 (TrueBatch Tablets, whose engine this is a copy of) and 18 November 2026
(TrueBatch API: the plan `api-plan.md` and the minimum register). Built the Logbook way (the platform Logbook is the model for structure, patterns
and size), not the Batchwright way.

## Product
- **TrueBatch API** is the batch record for making an API by chemical synthesis: one stage per synthesis step (each
  makes an intermediate with its own yield and hold time, used by the next stage), then crystallisation, isolation,
  drying and milling, and **Pack and label** as the last stage of the same record (owner, 18 Nov 2026: no separate
  packing product). Out of scope: fermentation and cell culture, extraction from natural sources,
  radiopharmaceuticals, sterile APIs after the sterilisation point, clinical-trial APIs, continuous flow.
- **A copy of the TrueBatch Tablets engine, no new mechanism.** The API's differences are data: new blocks (data
  files), one new template (T28 molar quantity), the batch header in kg, the formula per stage and one more published
  view (`output_lot_v1`). The sections below "Platform" are those of TrueBatch Tablets; where they speak of tablets,
  read the API parts here.

## TrueBatch API (phase C, 18 Nov 2026)
- **Master.** The header names the API as a material of master data (so MMS can stock its lots), the API expected per
  batch in kg, its molecular weight as isolated, the retest period, and whether it is an intermediate for stores. Each
  formula line is charged in one stage, per batch (kg, L, units), per kg of the stage's key input, or by molar
  equivalents of it (T28); the key input is the stage's starting material, or the intermediate of the stage it uses,
  taken as weighed or yielded once recorded. A solvent line may allow its recovered material (TA-24): the step then
  takes a released lot of either.
- **Blocks** (data files, `shared/blocks/`): the Tablets blocks weigh, charge, mix, dry, dry-constant, sieve,
  sieve-analysis, sub-batch-combine, check, qa-sample (in g), stage-yield, line-clearance, pack-material-issue,
  printed-reconciliation, destruction; new: charge-liquid, react, separate, distil and distil-dry, isolate and
  filter-keep, column, container-issue and container-return, container-fill. A variant whose required fields differ is
  its own block (owner, 18 Nov 2026), as dry and dry-constant.
- **Pack and label** is the last stage of a master that packs (TA-26, master check): drums and labels issued, each drum
  filled and labelled (one round per drum), labels reconciled, leftovers destroyed. A count typed in a step that counts
  a formula line in units (drums expected) is the line's count; a copy to a new batch size scales neither counts nor
  the nominal fill per container (notBatch 'container').
- **Retest date** (TA-27): the end of the month before the date of manufacture + the retest period, never typed;
  never later than the date of a lot used in the batch of the API itself, or of a starting material the master marks
  as a finished API whose retest date carries (a blend or a reprocessing into another grade code, TA-25), with the lot
  named. A key starting material or a crude intermediate of a synthesis does not cap it (ICH Q7). On the batch screen, the record and `output_lot_v1`.
- **Views**: `batch_fact_v1` gives the net kg packed (`good_quantity`, `good_unit` kg) and its yield from the last stage
  yield; `material_use_v1` counts weighings, liquids charged, the wash of each isolation load (its wash lot and
  quantity, `0027`), the eluent of each column portion (its eluent lot and portion volume, pooled or rejected, `0033`)
  and containers and labels issued less those counted back;
  `output_lot_v1` lists the API (or intermediate) lot of each batch with its net kg, containers, dates and QA release,
  and a recovered-solvent lot for each solvent sent to recovery. Published ids use the prefix `truebatch_api:`.

## Platform
- Runs on the Medhanta platform. Core provides people, sign-in, permissions, e-signature re-authentication and master
  data. Normal platform sign-in (OIDC through core, one person per browser).
- Optional links: MMS (lots, status, assay, LOD), Logbook (equipment and room status), Deviations, QMS (change
  control numbers). Every link has a hand-entry fallback with a second-person check.
- Sessions as the Logbook's: 15 minutes idle (background polls never count); a tap or a key on the screen counts as
  use (at most one renewal a minute); the session ends with core's sign-on (8 hours).

## Links
Owner decisions of 15 November 2026 (TrueBatch Tablets, whose engine this is a copy of) and 18 November 2026
(TrueBatch API: the plan `api-plan.md` and the minimum register). Built as the Logbook's link clients: one client (`server/links.ts`) reads each
provider's report views live through `<PROVIDER>_DATABASE_URL`, which the platform writes only while the link is on;
nothing is copied or cached. A read is **absent** (no URL: not licensed or switched off), **down** (refused or not
answering) or **ok**.
- **Ok: pull only.** The value comes from the provider, as read, and is kept with the record (PL-07); it cannot be
  typed over.
- **Absent or down: by hand.** The value is typed from the label or certificate, the step needs a second-person check,
  the value is stored with source `hand` (and whether the link was absent or down), and QA's review lists it.
- **Deviations** (`deviation_v1`): a note's reference must exist; while the link answers its status is Deviations'
  (closed, rejected or cancelled there counts as closed; *cancelled* is Deviations' "Cancelled by QA: not a
  deviation", shown as "cancelled: not a deviation", owner 20 Nov 2026) and QA cannot close it by hand. By hand: a QA person other than the one
  who typed the number closes it. The number flows back (owner, 17 November 2026): a note written without a number
  that Deviations filed a deviation from (`deviation_v1.source_ref` = the note's `deviation_note_v1.source_ref`) is
  that deviation, read live while the link answers: its number and status are shown on the step, the batch screen,
  QA's review and the PDF, and it blocks release until closed there. A number typed while the link was off says
  "typed by hand".
- **A note without a number is decided here** (owner decision 20 Nov 2026; replaces Deviations filing every such note
  on its own). A deviation note written without a number is an *exception* of the batch record. A person holding
  `truebatch_api.exception.decide` (granted per employee in the platform's permission register, no role gives it)
  chooses once: **Close here**, with a reason and an e-signature (meaning *Exception closed here*; batch event
  `exception_closed`), or **Send to Deviations** (batch event `exception_sent`, no signature; offered only while the
  Deviations link is not absent). `deviation_note_v1` has two new last columns (0023): `decision` (`open`, `closed`,
  `sent`; null for a note written with a number) and `sent_at`; the Deviations system files only notes with
  `sent_at`, keyed by `source_ref` as before, and the number then flows back as above. QA's release and rejection wait
  until every such note is closed here or sent and filed in Deviations; closed-here notes show with who, when and why
  on the step, the batch screen, QA's review and the PDF. Production approval does not wait for the decision.
- **QMS** (`change_v1`, planned): the change control at approval must exist and be QA-approved, in a step of
  `CHANGE_STEPS`, and its products must name the master's product (code or name, without case); one that names no
  product is taken with a warning to QA. By hand: another person makes the version effective.
- **Logbook** (`equipment_status_v1`, planned): a machine or room must be fit for use and not in use by another batch,
  and not kept for another product: after an antibiotic the Logbook names in `only_product` (its last column, read
  null-safely through `to_jsonb`, so a view without it means any product) the one product that may follow until a
  product-changeover cleaning is verified there; any other product is refused in plain words, the same product goes on
  (owner, 17 Nov 2026). The product compared is the one the batch publishes (`batch_fact_v1` / `packing_batch_v1`
  `product_code`, the master's header);
  the Logbook's reasons are shown word for word (each without its own closing stop inside our sentence); a status
  older than 5 minutes counts as down. While the link answers, the machine and room pickers offer only what the
  Logbook has and name the ones left out (`shared/engine/picks.ts`, `inLogbook`); absent or down, every one is offered. Line clearance takes
  clean, cleaned on and cleaned by from it; the previous product and batch is offered from this product's own batches
  that named the room or line before (one tap; typed only when another product used it since). An empty picker says
  why: where the machines of its type stand, or that master data has none (owner, 17 Nov 2026). By hand: the status-label questions, each answered yes.
- **MMS** (`lot_v1`, `lot_test_v1`, planned, with numbers): the lot must exist, be the line's material, released, in
  date and not past retest; assay, water, LOD and content come as numbers in %, the assay on the master's basis. By
  hand: the lot label's status and date, the certificate values and their report number. A quantity taken from a lot
  pulled from MMS (a net weight, a packing material issued) may not be more than MMS shows available (owner, 16 Nov
  2026): MMS's balance of the lot (`lot_v1.stock`, in `lot_v1.unit`, MMS D-61) less what this product already used from it as
  its `material_use_v1` gives it (`shared/engine/stock.ts`), checked when it is recorded or corrected and when the
  step is signed done. An MMS whose `lot_v1` has no stock yet, or a lot typed by hand, is not compared. What the other
  TrueBatch product used from the same lot is not read (each product uses its own kind of material).
- **Dispensing ahead** (TrueBatch Tablets, 1 Dec 2026, ported): MMS publishes the lot it picked for a line before the
  batch record has one (`report.dispense_lot_pick_v1`: `pick_id`, `batch_number`, `line_key`, the material,
  `lot_number`, `picked_by`, `picked_at`, `product`, `pick_reason`, `change_reason`), read through the MMS link (this
  product's rows, the batch number without case). For a weigh step whose target depends on its lot, not signed and
  with no lot yet, the server records the standing pick (the latest of the line): one insert-only `value` event
  without a person (`mmsPick` in its payload, `db/migrations/0034`), the lot read from MMS with its certificate values
  as any lot is, shown "Lot … picked in MMS by … at …"; the target is then worked out for it and published with
  `target_lot_number`. A new `pick_id` of the line (a changed pick) replaces a lot recorded from an earlier pick. While
  a pick stands, another lot recorded here is refused (change the pick in MMS); after an undo the standing pick is
  taken again. A pick that cannot be used (not released, expired, another material) is not recorded; why is the
  line's `target_reason`. No pick view TrueBatch may read, or MMS down: the lot is picked here as before. Taken at
  issue, after every action and by the per-minute job.
- **Undo: weigh another lot** (fix 1 Dec 2026, TrueBatch Tablets A7 ported, `db/migrations/0030` to `0032`): a weigh
  step whose lot was wrong (or whose certificate values differ) is undone with a reason and a signature ("performed"),
  while no later step uses it: the next step of the stage has nothing recorded and no result of another step was
  worked out from it. One insert-only step event `undone`; the step is back in progress with nothing recorded, the
  values before stay in the record as undone (history, review, PDF). It is weighed again (another lot, taken again
  from MMS when dispensing is done there: MMS's weighings made before the undo never count) and signed again.
  `material_use_v1` and `reading_v1` leave the weighing out until it is signed again, then give the new lot and
  readings. Only the weigh step: a packing material issue is counted back, not undone.
- **Dispensing in MMS** (owner, 29 Nov 2026: "against the BOM generated by batch record dispensing happens here [in
  MMS] ... connected to balance"; pull, don't type: the weight is entered once, in MMS; as TrueBatch Tablets).
  TrueBatch API publishes `report.batch_requirement_v1` (`db/migrations/0025`, the same name and columns as Tablets'),
  one row per weigh step instance (a sub-batch has its own), keyed by `batch_number` and `line_key` (the formula line's
  key, `@<stage>.<sub>.<step>` where it is not unique: `shared/engine/dispense.ts` lineKeys): `product_code`,
  `product_master_id`, `batch_status` (as `batch_fact_v1.status`), `step_key`, `step_name`, `material_code`,
  `material_master_id`, `role`, `target_quantity` and `unit` (the engine's own target: per batch, per kg of the stage's
  key input or by equivalents, adjusted as the line says; null while it cannot be worked out: a target of the lot before
  the lot is recorded here, a step not applicable, and a target per kg or by equivalents of the key input until
  that key input is charged in this batch: MMS never dispenses on the planned key input), `tolerance_pct`, `target_lot_number` (set when the target was worked
  out with that lot's certificate values), `dispensed` (the step is signed done), `read_at`, `data_as_of`, and (`0026`) `target_reason`: null when the target
  is set, else why not yet, in words for the booth (`shared/engine/dispense.ts` targetReason), and (`0029`, as every
  TrueBatch edition) `undone_at` and `undo_reason`: when the weighing step was last undone and the reason signed
  ("Undo: weigh another lot", below); null when it never was; and `nominal_quantity` (0040, after `dispensing_rooms` 0039; loop round 3, 1 Dec 2026): while the target is not known, the line's formula quantity for the batch before its lot's adjustment, in `unit`; MMS proposes a lot picked ahead only when it covers at least that. `role` is the
  agreed list: a starting material is published as `api`, a reagent, catalyst or processing aid as `excipient`, a
  solvent as `solvent`, a packing material as `packing` (ROLE_OF). Only the weigh step is dispensed in MMS: a liquid
  charged by flowmeter, level or weight (charge-liquid) is measured at the vessel. The target is kept in the
  insert-only `batch_requirement` when it changes: at issue, after every action and once a minute for every unfinished
  batch (`server/dispense.ts`). MMS publishes each weighing (`report.dispense_v1`; appended `simulated` and `product`),
  read through the MMS link: only this product's rows (`product` = the manifest's product name, `truebatch_api`), and of
  those only the weighings that count: dispensed, not cancelled, and not refused by QA in MMS (`typed_qa_refused`,
  `outside_qa_refused`: their stock went back). A weighing on a simulated balance is refused outside a demo
  installation; in a demo (`TRUEBATCH_DEMO=1`) it is taken and the record says "SIMULATED BALANCE, demo". While
  TrueBatch may read it, the weigh step takes the lot, the balance and the sums of the gross and tare weights from there
  ("Take from MMS"), each converted exactly to kg (a weight in L or any other kind is refused, never turned into a mass
  through a density), never typed. Refused in words: no weighing yet, another material, two lots, not the lot the
  target was worked out for, gross − tare not the net. The step's own checks are unchanged; QA's decision in MMS is
  kept in the record; the step is signed only while MMS still has the weighings taken. MMS not linked, or no readable
  `dispense_v1`: typed as before. MMS down: typed, marked typed by hand.
- **Recruitment** (`training_v1`, owner 17 Nov 2026: only trained people sign): one row per person and skill
  (`person_login`, `skill_code`, `skill_title`, `trained_on`, `valid_until`, `qualified`, already false when expired),
  read through `RECRUITMENT_DATABASE_URL`. A master step may name the training it needs (`step.training`: the skill's
  code and title, picked in the designer's Signatures section from the skills `training_v1` lists; typed only while
  the link is off or down; none by default, so existing masters do not change). The plain view says "Done by a
  person trained in SOP-… (Recruitment)". When a person signs such a step as performed or checked, the server reads
  their row by their login and the skill now (`shared/engine/training.ts`, `trainingCheck`): qualified, the signing
  event records `training` (code, title, trained on, valid until, as read) and the signed content includes it; not
  qualified, expired or missing, the signature is refused in plain words ("<name> has no valid training in <skill>
  (Recruitment): ask QA, or another trained person signs."). Link off or down: the sign dialog asks the signer to
  tick "I am trained in <skill>", and the signature records `training` from `hand` ("training typed by hand
  (Recruitment not reachable)"), shown on the step, listed in QA's release review and in the PDF (TA-23). A step
  marked not applicable, a QA hold release and the batch-level signatures do not read training.
- **LIMS** (`coa_v1`, readers round 2, Tablets round 40): QC approval picks this batch's approved release CoA (a
  MATERIAL sample of the API's master-data item whose lot number is the batch number: the API is a material); a lot
  typed by hand picks its QC report from the lot's approved release or retest CoAs of the line's material. The pick
  keeps the CoA as its source ("QC report COA… (LIMS CoA …)" on the release screen and the PDF); any other number is
  refused with the reason (shared/engine/lims.ts). Link off or down: typed by hand and marked so. API has no step
  field that is a result of the release CoA.
- **LIMS in-process tests** (Tablets rounds 42-43; owner: in-process lab tests are picked, not typed): a field marked
  `qc: 'in_process'` (react's IPC result when the master sets its unit; the new "QC lab in-process test" block for KF
  water, residual solvent and the like) makes its step open a lab request when it starts, published as
  `lab_request_v1` (db/migrations/0020, the same name and columns as Tablets'; id '<batch>/<stage.sub.step.round>').
  While LIMS answers, the field picks the reported figure of `result_v1` of an approved in-process report of that
  request, or of an EARLIER round of the same step not picked by another round (a reaction's sample of round 3 decides
  round 5; the record says "sampled in round 3 at …"); typing is refused. Absent or down: typed by hand and marked so.
  A request is done once picked (or its result typed by hand), cancelled when the round is not applicable, the step's
  rounds end without picking it, or the batch is rejected or production approved. Floor checks ("check") stay typed.
  A step started before this (its "started" event has no lab request) is never stuck: its in-process fields are typed
  by hand even while LIMS answers ("BY HAND: started before LIMS in-process requests"), checked by a second person and
  listed for QA (Tablets round 43). A result that names the field it answers (result_v1.ipc_field, Tablets round 44)
  fills only that field; one that names none is matched by its unit. Tablets round 45 (agreed with LIMS: its
  in-process specification is per product): each test of `lab_request_v1.tests` has a `code` unique within the master
  (`ipcCodes`), '<block id>.<field name>' ('react.ipcResult', 'lab-test.result'), with '@<n>' when the block is in the
  master more than once (n: its occurrence, stages and steps in order: 'react.ipcResult@2'); the master check shows an
  info line (ℹ️, never blocking) on each such step that opens a request: "LIMS specification must map each occurrence".
  A result naming its code (result_v1.ipc_code) fills only the field of that code; without it the round 44 rule holds.
  The view is replaced in place (db/migrations/0021, same name and columns); a request opened before has code null.
- **Readings for CPV** (Tablets round 46, `db/migrations/0024`): `reading_v1`, one row per recorded number of a step
  signed done, as the record holds it now (a correction replaces it, `corrected` says so): `reading_id` ('<batch
  number>/<stage.sub-batch.step.round>/<field>/<reading_no>'), `batch_number`, `product_code`, `stage` (name), `step`
  (keys, as `material_use_v1`), `step_name`, `sub_batch`, `round`, `block`, `parameter` (the field's label; a "check a
  value" or "QC lab in-process test" step: what it checks), `field`, `reading_no` (a list of readings: one row each, in
  order), `value` (numeric), `unit`, `low_limit`, `high_limit` (numeric), `limit_unit` (may differ from `unit`: the
  reader converts), `limit_of` ('each': a C1 on the value; 'mean': a T7 on the list, the limit is the mean's),
  `recorded_at`, `corrected`, `read_at`, `data_as_of`. The limits are the master step's written limit setting the block
  checks the field against, or a fixed limit the block writes; none for an earlier step's result. Every number field
  of the blocks an API master may use feeds it (`shared/engine/readings.ts`; the list is kept in the database as
  `reading_parameters`, not published; a test compares the two, so a new number field needs a migration). Read by
  Operations (CPV).
- **Published** (`db/migrations/0006_report_views.sql`): `batch_fact_v1` and `equipment_use_v1` with Batchwright's
  names and columns, so the Logbook and Deviations read TrueBatch as they read Batchwright, and `deviation_note_v1`
  for Deviations to file notes later. `batch_fact_v1` has one more column at its end (`0007`): `manufactured_on`, the
  date of manufacture, the plant-time date the batch's first processing step started (null before), which TrueBatch
  Tablets Packing reads; readers of Batchwright's columns select them by name and are not affected. `0008` adds
  `product_name` and `master_version` at the end (family_code is the master version's number); `0015` adds the
  output counts for OEE and packing: `good_quantity` (the good tablets of the tablet reconciliation, whole),
  `good_unit` ('tablets') and `yield_percent`, null until that step is done; `0017` adds `released_at` (the time of
  QA's release event) and `released_by` (the name printed on its e-signature), null until released, as packing; it publishes
  `material_use_v1`: per signed weighing step its lot, material and net quantity (status dispensed, or corrected with
  the corrected quantity); MMS reduces the lot's stock by reading it (owner decision), nothing is sent. `0011`: a
  machine or room is in use by its **batch**, not its step or stage (cleaning is due between batches, not between the
  stages of one batch): `equipment_use_v1` has one row per batch and machine or room (sub-batches included), from the
  first start of a step of the batch that names it until every stage of the batch that names it, or whose rooms allow
  its room (by code or area), has closed (the batch event `stage_closed`, recorded once by the action that closes it,
  `0010`), or the production approval or rejection if earlier. So the binder preparation and the granulation in RM-104
  are one use, not dirty between them, and the Logbook marks it dirty after the last; another batch is another use. A
  picked machine or room keeps its room's area for this. A weighing instrument (a balance, by the type rule of
  `shared/engine/picks.ts`) is never a use: shared by the batches weighing on it, it is neither in use by a batch nor
  dirty between weighings; the record keeps which balance was used and the Logbook checks its calibration as before. Both views add `step_name` at the end ("Granulation › Granulate to
  an end point", kept with the step's start); `step` stays the keys. `0013` (17 Nov 2026): the use's `step` and
  `step_name` are the step that names it **last** (the latest started), so the Logbook's "last used by … (stage ›
  step)" names where it was last used. `0014`: a machine or room named only in line clearance steps (a room, the
  packing line) was used by the stage, so its `step_name` is the stage's name ("Blending"); a machine operated in a
  process step keeps that step. `0016` (whole-suite run, S17): a use starts when the machine or room was first
  recorded on a step, not at that step's start, so a room refused until its changeover cleaning was done does not
  overlap that cleaning in the Logbook. `material_use_v1` gives the quantity in the
  material's unit in master data, read when the step is signed done (g and mg exactly in kg for a kg material).
- **QA terminates a batch** (owner, 16 Nov 2026): a batch still in production (before production approval) that
  cannot be finished is terminated by QA (`qa.release`) from the batch screen or the "To review" list, with a reason
  and an e-signature meaning "rejected". It is a rejection (batch event `rejected` with `terminated`), so the status is
  rejected (`batch_fact_v1`: REJECTED), the record is kept and takes no more actions, and `equipment_use_v1` ends every
  open use of the batch then (machines and rooms dirty, no longer in use). Screens, review and PDF say "Terminated by
  … at …: reason", followed by what went back to stores.
  **Material of a terminated batch** (owner, 16 Nov 2026, both products): when the batch has used material (signed
  weighings, packing material issued), the "Terminate batch" window also asks, for each lot it used, how much went
  back to stores unused; the rest counts as used (destroyed or in the batch). Refused unless every lot is answered,
  from 0 up to what the batch counts as used of the lot (as published), and only for lots it used. The answers are
  kept in the terminate event, `payload.returns` [{lot, material, value, unit}], in the unit `material_use_v1`
  publishes for the lot, and signed with it. `material_use_v1` (`db/migrations/0012`; packing `0105`) takes them off:
  same columns and rows, `quantity` is now the quantity as before less what was returned of the same lot and unit,
  taken off the batch's uses of that lot from its last step back (stage, sub-batch, step, round), never below 0;
  `data_as_of` is then the later of the step's last event and the termination. So MMS shows the returned material
  available again with no change there. The app counts the same when it compares a lot with MMS's stock
  (`shared/engine/stock.ts`: materialUses, issuedLots, returnProblems). A batch that used no material is asked nothing.
- **Where machines are**: a stage that works machines or names a room chooses the rooms it may run in (master check,
  TA-11); the floor is offered the machines of the field's type standing in those rooms. A balance is offered where
  the weighing is done: in one of the master's **dispensing rooms** (header, picked from master data's rooms; a new
  tablet master starts with none, as a segregated block's booth may also be in a "Dispensing" area (17 Nov 2026 run);
  the rooms where a weighing balance stands are listed first; a master that weighs and names none is ⛔),
  or in a room the stage allows, never in a QC or laboratory area (`shared/engine/picks.ts`, the same rule on the
  server and the screen). Not every area called dispensing: a liquids block's "Liquid dispensing" balance is not
  offered to a tablet weighing. A version approved before the setting reads the rooms of the Dispensing area.
  The designer lists first the areas and rooms where the stage's machines stand (by type, from master data), and the
  master check warns (⚠️, TA-11) when no machine of a step's type stands in the rooms its stage allows, naming where
  the machines of that type stand: the floor's picker would be empty (17 Nov 2026 run: the disintegration tester in
  the QC lab). A warning, not ⛔: master data changes without a new master version, and the floor checks it again.
- **Pick lists from master data** (17 Nov 2026 run): the product pick lists offer the products whose dosage form
  names the product's dosage form (tablets; `web/src/product.ts`), not injections or capsules. Master data does not
  say whether a product is a bulk or a pack, so a pack product is still offered. Rooms read "code · name (area)".
- **What the master check reports**: everything the plain view would show as not set (a required setting, a hold
  time, a stage's responsible role, the stop check of a repeat-until step); an optional setting left empty is left out
  of the plain view's sentences, as the engine leaves it out. A temperature recorded with its optional limits left
  empty is a warning (the disintegration medium, an inlet or forming temperature). A stage's yield on an earlier
  stage's output is ⛔ when the stage adds formula materials (blending with extragranular materials and the
  lubricant: the yield would read above 100 %); the skeletons take blending's yield on the theoretical core batch
  weight. The messages carry no internal codes (rules, templates, failure cases).

## Rules and where they are enforced
- 22 TrueBatch GMP rules (EU GMP Part I and Annex 11, 21 CFR 211 and Part 11, Revised Schedule M), listed in
  `rules.md`. Each is checked **once, in the app**.
- The database only protects records: an insert-only audit trail, locked signed records, and only the app may write.

## Engine
- About 40 calculation and check templates, each a small pure function. No formula language.
- Step blocks are **data**: a description of their fields, templates, signatures and limits. One engine runs all blocks.
  The library holds the standard tablet steps, from sifting to the reconciliation of tablets (`shared/blocks/`). A text
  setting may have a fixed list the author picks from.
- A fixed, short list of units. Counts are whole (owner, 17 Nov 2026): tablets counted by weight are rounded to the
  whole tablet, packs from tablets to whole packs (down); a count is named as people count it (tablets, packs, nos).
- A result is shown by its figure and its limit in a few words, with one verdict (the screen's chip, the PDF's
  verdict line); its worked line stays with it ("How it was worked out"; in the PDF under the figure)
  (`shared/engine/plain.ts`, owner 17 Nov 2026). Times are shown to the minute.
- A master version is stored as one JSON document.
- The designer is forms and ordered lists.
- Server timers as the Logbook does them. In a demo installation only (`TRUEBATCH_DEMO=1`, set by the platform for the
  demo customer alone) a person with the demo permission may end a running wait at once; the skip is an insert-only
  step event the timers count as the wait satisfied (owner, 15 November 2026; README "Demo installations"). A mixing
  time (T13 from a start timer to an end timer) is such a wait too: once skipped, its lower limit counts as met, the
  recorded duration and the upper limit are kept, and the result says "DEMO: wait skipped" (16 November 2026).
- The second-person checker signs on their own device.
- Version 1: weights are typed (no balance connection). Since 29 Nov 2026 a plant whose MMS dispenses on its balances
  takes them from MMS ("Dispensing in MMS", Links).
- PDF output as the Logbook does its exports.

## Calculation checks
Owner decision of 15 November 2026. The master check also runs calculation checks: error-proofing of the
calculations while a master is built. They are **not GMP rules** and are not among the 22. A **refusal** (⛔) is a
clear maths error: a calculation the templates library refuses (water or solvent counted twice, a salt factor up to
the weighed form with a potency stated as parent or element, molecules per salt unit ignored, a negative filler or
solvent, IU or CFU turned into a mass, weight variation on coated tablets other than film-coated, a property that does
not mix by mass), or the master's own numbers disagreeing (a batch quantity against per tablet × batch size, one
material twice with two quantities, the coating lines against coated − core, the API per tablet against the label
claim for each strength, mEq without the ion charge, an in-process result without its type, a liquid made in excess
without the amount to apply per charge); it shows on its item and must be fixed. A **warning** (⚠️) is an "it depends"
question only the author can answer (label basis per market and strength, herbal line, ratio basis, double
adjustment, a written salt factor, a weight that does not fit the tooling, a weight target without its stage, a
solvent-wet API, a removed processing aid, a one-sided particle-size limit, a moved order-critical step): the author
picks an answer, with a reason where asked, and the answer is kept in the master document and shown to the checker
and QA. An unanswered warning blocks "Send for review" like a refusal. The list, with the formulation each comes from
(1,000-formulation test, waves 1-5), is in `shared/templates/README.md`.

## Testing
- Tests per rule and per template, and a few browser journeys.
- No Batchwright machinery: no control register, mutation testing, golden batches, API contract package, CLI, sandbox,
  continuity or markets.
