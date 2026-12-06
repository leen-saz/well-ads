# App analytics (dashboard side)

Leen decided (2026-12-06) that the app is a second goal besides leads: installs. This PR builds the **dashboard side with empty
slots**; the PostHog data (project Well App) is wired in a separate PR once a read-only key exists. Until then every app number reads
«بانتظار الربط», never a zero.

## Goal model: `app_install`

- `pipeline/classify.py` `goal_of(ad)` decides the goal (applied by `apply_all`, in `fetch_data.py` and `build.py`).
  - Platform objective first (`objective`, `channel`, `subchannel` on the ad): `APP_PROMOTION`, `APP_INSTALL(S)`, `APP_EVENTS`,
    `OUTCOME_APP_PROMOTION`, Google App campaigns (`MULTI_CHANNEL`, `APP_CAMPAIGN*`). Meta/TikTok/Snap/Google fetchers now keep the field.
  - Then the ad name, then the campaign name: patterns in `pipeline/config/goals.json` («Well App», «Cycle Tracking», «Mood Tracking»,
    «Fasting», «تطبيق ويل»). A name hit fixes ads wrongly classed `lead` / `other` / `traffic`; a `messages` ad keeps its goal.
- Test: `pipeline/tests/test_goal_classify.py` (name fixtures, objectives, lead ads that must stay lead).

## What an app-install ad shows

| | lead ad | app-install ad |
|---|---|---|
| result | leads (+ chats) | «تحميل» = the platform's own install count, else «بانتظار الربط» |
| cost | cost per lead = lead spend ÷ leads | «تكلفة التحميل (CPI)» = spend ÷ installs |
| rate | click → lead | «نقرة إلى تحميل» = installs ÷ clicks |

- Its platform «lead» columns never count as results; its spend is not in cost per result, cost per lead, the lead journey
  (`outcome()`), the judge input, or the auditor's recomputation (`facts.ts`). `countsAsLead` keeps it out.
- Installs: optional **column 7** of `rows` (`[key, day, spend, impr, clicks, leads, conv, installs]`) for app-install ads only.
  The pipeline does not emit it yet (`dash_split.rows_cols` also carries 7 columns: extend both when installs arrive).
- Every cost shows its basis («X ÷ N تحميل / نتيجة»).

## Goal filter

`goal.ts` + `GoalFilter.tsx`: الكل / ليدز / محادثات / تطبيق, kept in the URL as `?goal=` (`lead`, `messages`, `app_install`), next to the
department filter on `/overview/` and on the creative page. `filterGoal` filters once on the data (like `filterDept`) so every card, chart,
funnel and table agrees; the two compose, and department scoping is untouched. Under the app goal the lead journey steps aside; under
leads/conversations the app section steps aside.

## The app block (data contract for the PostHog step)

```ts
dash.app = { updated_at?: ISO, source?: string, rows: AppDay[] }
AppDay   = { day: 'YYYY-MM-DD' /* Riyadh */, installs, signups, bookings_started, checkouts_started, payments, revenue_sar }
```

| field | PostHog event |
|---|---|
| installs | `Application Installed` |
| signups | `yakeen_verified` (after `otp_verified`) |
| bookings_started / checkouts_started | `booking_started` / `checkout_started` |
| payments | `payment_succeeded` (successful payments = the app's closings) |
| revenue_sar | Σ `price_minor` / 100 of `payment_succeeded` |

Aggregates per day only, no per-user data; test users are excluded upstream (cohort 143312). `app.ts` `appBlock()` is the loader: the block
is optional, bad rows are dropped, a repeated day keeps the last, and no valid row means `null` (not zeros). A period with no row in the
block is «بانتظار الربط». Last-month comparison only when the block reaches back that far and the earlier window has something in it.
The block belongs to the whole account: inside one department it is dropped (events carry no department).

## `/overview/` (renamed «التحليلات» / Analytics; the URL is unchanged): five headline cards

Only five cards sit at the top (`headline.ts`, `HeadlineCards.tsx`), each with the change against the same days of last month, following the
period, department and goal filters: **الصرف** (all platforms), **نتائج الليدز** (form leads + chats, as «النتائج» always was), **نتائج التحميلات**
(the app block's installs, else the platforms' own count), **المبيعات** (CRM «المبيعات» + app `revenue_sar`, split shown: «CRM X · التطبيق Y»,
each source counted on its own, so a sale present in both systems counts twice: the card says so; no de-duplication yet), and **العائد على الصرف
(ROAS)** = all sales ÷ all spend, blended (app sales are not attributed to platforms yet; the basis is written on the card).
«العائد حسب المصدر» stays visible right under them. Everything else (click rate, cost per result, results, funnel, analysis, ads table) and the
app section are folded into collapsed sections («تفاصيل», «التطبيق»); nothing was deleted. App values read from `dash.app` when present
and show «بانتظار الربط» only while the block is missing. «المدفوع» (money paid) is now «المبيعات» wherever it means that.

## «التطبيق» section (folded)

Under the leads section (`AppSection.tsx`): installs, sign-ups, closings, revenue (SAR), rates install→sign-up→booking→payment, an app funnel,
same period picker and month comparison. Visibly reserved «قريباً»: app ad cost, CPI, ROAS, per-platform split (installs have no Airbridge
attribution yet). No targets yet: the judge/auditor do not judge app numbers.

## Fixtures

`src/modules/overview/app.fixture.ts` is synthetic (round invented numbers) and only imported by tests. The repo is public: no real
numbers, names or ids.
