-- إصلاح صلاحيات السوق (مراجعة أمان ٢٤/١٢)
-- المشكلة: سياسات RLS موجودة لكن صلاحيات الجدول مسحوبة، فالتاجر ما يقدرش يكتب
-- (save_merchant / save_product / المفضلة / البلاغات / مستندات التوثيق / تعديل الملف الشخصي).

-- 1) صلاحيات ناقصة (RLS لسه هي اللي بتحدد الصفوف)
grant insert on public.favorites to authenticated;
grant insert on public.reports to authenticated;
grant insert on public.contact_events to authenticated;
grant insert on public.merchant_documents to authenticated;
grant insert, update on public.products to authenticated;
grant insert, update on public.product_images to authenticated;
grant update (phone, whatsapp) on public.merchant_contacts to authenticated;
grant update (full_name, phone, governorate_id, business_type, terms_accepted_at, updated_at)
  on public.profiles to authenticated;

-- 2) save_merchant: كان INVOKER ويقرأ merchants.owner_id المحجوب عن authenticated
--    بقى DEFINER بفحص ملكية صريح، وowner_id مش بيتكشف.
create or replace function public.save_merchant(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not private.is_active_user() then raise exception 'forbidden' using errcode = '42501'; end if;
  select id into v_id from public.merchants where owner_id = auth.uid();
  if v_id is null then
    insert into public.merchants (owner_id, name, description, governorate_id, area, address, working_hours)
    values (auth.uid(), btrim(p->>'name'), coalesce(p->>'description',''), (p->>'governorate_id')::smallint,
            coalesce(p->>'area',''), coalesce(p->>'address',''), coalesce(p->>'working_hours',''))
    returning id into v_id;
    insert into public.merchant_contacts (merchant_id, phone, whatsapp)
    values (v_id, p->>'phone', p->>'whatsapp')
    on conflict (merchant_id) do update set phone = excluded.phone, whatsapp = excluded.whatsapp;
  else
    update public.merchants set name = btrim(p->>'name'), description = coalesce(p->>'description',''),
      governorate_id = (p->>'governorate_id')::smallint, area = coalesce(p->>'area',''),
      address = coalesce(p->>'address',''), working_hours = coalesce(p->>'working_hours','')
     where id = v_id and owner_id = auth.uid();
    if not found then raise exception 'forbidden' using errcode = '42501'; end if;
    insert into public.merchant_contacts (merchant_id, phone, whatsapp)
    values (v_id, p->>'phone', p->>'whatsapp')
    on conflict (merchant_id) do update set phone = excluded.phone, whatsapp = excluded.whatsapp;
  end if;
  return v_id;
end $$;
revoke all on function public.save_merchant(jsonb) from public;
revoke all on function public.save_merchant(jsonb) from anon;
grant execute on function public.save_merchant(jsonb) to authenticated;

-- 3) save_product: نفس المشكلة. DEFINER + فحص أن المنتج بتاع تاجر المستخدم.
create or replace function public.save_product(p_id uuid, p jsonb, p_colors smallint[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; v_merchant uuid;
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not private.is_active_user() then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(cardinality(p_colors), 0) > 30 then raise exception 'too_many_colors' using errcode = '22023'; end if;
  select id into v_merchant from public.merchants where owner_id = auth.uid();
  if v_merchant is null then raise exception 'merchant_required' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.products (merchant_id, category_id, title, description, composition, width_cm, weight_gsm,
                                 price, unit, roll_length_m, meters_per_kg, min_order, stock_qty, availability, is_active)
    values (v_merchant, (p->>'category_id')::uuid, btrim(p->>'title'), coalesce(p->>'description',''),
            coalesce(p->>'composition',''), (p->>'width_cm')::numeric, (p->>'weight_gsm')::numeric,
            (p->>'price')::numeric, (p->>'unit')::public.sale_unit, (p->>'roll_length_m')::numeric,
            (p->>'meters_per_kg')::numeric,
            (p->>'min_order')::numeric, (p->>'stock_qty')::numeric,
            (p->>'availability')::public.availability, coalesce((p->>'is_active')::boolean, true))
    returning id into v_id;
  else
    update public.products set
      category_id = (p->>'category_id')::uuid, title = btrim(p->>'title'), description = coalesce(p->>'description',''),
      composition = coalesce(p->>'composition',''), width_cm = (p->>'width_cm')::numeric,
      weight_gsm = (p->>'weight_gsm')::numeric, price = (p->>'price')::numeric,
      unit = (p->>'unit')::public.sale_unit, roll_length_m = (p->>'roll_length_m')::numeric,
      meters_per_kg = (p->>'meters_per_kg')::numeric,
      min_order = (p->>'min_order')::numeric, stock_qty = (p->>'stock_qty')::numeric,
      availability = (p->>'availability')::public.availability, is_active = coalesce((p->>'is_active')::boolean, true)
     where id = v_id and merchant_id = v_merchant;
    if not found then raise exception 'forbidden' using errcode = '42501'; end if;
    delete from public.product_colors where product_id = v_id and color_id <> all (coalesce(p_colors, '{}'));
  end if;
  insert into public.product_colors (product_id, color_id)
    select v_id, c from unnest(coalesce(p_colors, '{}')) c on conflict do nothing;
  return v_id;
end $$;
revoke all on function public.save_product(uuid, jsonb, smallint[]) from public;
revoke all on function public.save_product(uuid, jsonb, smallint[]) from anon;
grant execute on function public.save_product(uuid, jsonb, smallint[]) to authenticated;

-- 4) منع التاجر من تعديل حالة المراجعة بنفسه: UPDATE على أعمدة محددة فقط
--    (بدون moderation / moderation_note / merchant_id / search_text)
revoke update on public.products from authenticated;
grant update (category_id, title, description, composition, width_cm, weight_gsm, price, unit,
              roll_length_m, meters_per_kg, min_order, stock_qty, availability, is_active,
              price_per_meter, updated_at)
  on public.products to authenticated;

-- 5) private.inquiry_reported كانت متاحة لـ anon (بتقول لو استفسار عليه بلاغ)
--    سُحبت من anon/public، وفُضلت لـ authenticated لأن سياستي القراءة بتستعملها للأدمن.
revoke all on function private.inquiry_reported(uuid) from public;
revoke all on function private.inquiry_reported(uuid) from anon;
grant execute on function private.inquiry_reported(uuid) to authenticated;
