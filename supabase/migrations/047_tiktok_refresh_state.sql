-- 047: حالة تجديد دخول تيك توك (MCP) الحقيقية، بدل تاريخ انتهاء مفترض.
-- كل ساعة يجدد السحب (pipeline/tiktok/mcp.py) رمز التجديد ويسجل هنا نتيجة آخر محاولة: refresh_ok_at لآخر تجديد ناجح،
-- وrefresh_failed_at + refresh_error (رمز قصير بس) لآخر رفض من تيك توك. فحص الصحة (account_health) يقرأها بدل ما يخمن من تاريخ الربط.
-- expires_at يبقى للانتهاء الحقيقي فقط (لو رجّعه تيك توك)، فصفّرنا القيمة المفترضة (تاريخ الربط + 30 يوم) لتيك توك.
-- آمنة قبل النشر أو بعده: الأعمدة جديدة ويقرأها الكود فقط إذا وُجدت.

alter table public.connections add column if not exists refresh_ok_at timestamptz;
alter table public.connections add column if not exists refresh_failed_at timestamptz;
alter table public.connections add column if not exists refresh_error text check (refresh_error is null or refresh_error ~ '^[a-z0-9_]{1,40}$');

update public.connections set expires_at = null where platform = 'tiktok' and method = 'oauth' and refresh_ok_at is null;

insert into public.schema_migrations (name) values ('047_tiktok_refresh_state.sql') on conflict do nothing;
