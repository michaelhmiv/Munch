-- Production update for Pantry item profile serving display metadata.
-- Intentionally idempotent because fresh installs load canonical schema
-- before applying update files.

alter table munch.inventory_item_profiles
    add column if not exists serving_label text,
    add column if not exists serving_quantity numeric(14, 3),
    add column if not exists serving_unit text,
    add column if not exists serving_grams numeric(14, 3);

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'inventory_item_profiles_serving_quantity_positive'
    ) then
        alter table munch.inventory_item_profiles
            add constraint inventory_item_profiles_serving_quantity_positive
            check (serving_quantity is null or serving_quantity > 0);
    end if;
    if not exists (
        select 1 from pg_constraint
        where conname = 'inventory_item_profiles_serving_grams_positive'
    ) then
        alter table munch.inventory_item_profiles
            add constraint inventory_item_profiles_serving_grams_positive
            check (serving_grams is null or serving_grams > 0);
    end if;
end
$$;
