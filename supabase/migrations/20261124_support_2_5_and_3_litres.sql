-- 20261124_support_2_5_and_3_litres.sql
-- Allow 2.5L and 3.0L quantities across subscriptions, quantity_changes, and waitlist tables

-- 1. subscriptions table check constraint
ALTER TABLE public.subscriptions 
  DROP CONSTRAINT IF EXISTS subscriptions_quantity_litres_check;
ALTER TABLE public.subscriptions 
  ADD CONSTRAINT subscriptions_quantity_litres_check 
  CHECK (quantity_litres IN (0.5, 1.0, 1.5, 2.0, 2.5, 3.0));

-- 2. quantity_changes table check constraint
ALTER TABLE public.quantity_changes 
  DROP CONSTRAINT IF EXISTS quantity_changes_to_quantity_check;
ALTER TABLE public.quantity_changes 
  ADD CONSTRAINT quantity_changes_to_quantity_check 
  CHECK (to_quantity IN (0.5, 1.0, 1.5, 2.0, 2.5, 3.0));

-- 3. waitlist table check constraint
ALTER TABLE public.waitlist 
  DROP CONSTRAINT IF EXISTS waitlist_quantity_litres_check;
ALTER TABLE public.waitlist 
  ADD CONSTRAINT waitlist_quantity_litres_check 
  CHECK (quantity_litres IN (0.5, 1.0, 1.5, 2.0, 2.5, 3.0));
