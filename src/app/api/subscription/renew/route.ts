import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { calculateCarryForwardCreditBalance, calculateNetDueFromCredits, fetchMilkPrices, calculateDailyRate, calculateProRataAmount, sumCreditAdjustments, sumExtraMilkNetCharges } from '@/lib/billing';
import { getEarliestStartDateStr } from '@/lib/utils';
import Razorpay from 'razorpay';

const adminSupabase = createAdminClient();

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { target_month, quantity = 1.0, excluded_dates = [] } = body;

    if (!target_month) {
      return NextResponse.json({ success: false, message: 'target_month is required' }, { status: 400 });
    }

    // 1. Get existing subscription
    const { data: existingSub } = await adminSupabase
      .from('subscriptions')
      .select('id, status, plan_type, end_date, quantity_litres')
      .eq('customer_id', user.id)
      .single();

    if (!existingSub) {
      return NextResponse.json({ 
        success: false, 
        message: 'No subscription found to renew.' 
      }, { status: 404 });
    }

    // 2. Check if a billing month already exists and is paid
    const { data: existingBillingMonth } = await adminSupabase
      .from('billing_months')
      .select('id, payment_status')
      .eq('subscription_id', existingSub.id)
      .eq('billing_month', target_month)
      .single();

    if (existingBillingMonth && existingBillingMonth.payment_status === 'paid') {
      return NextResponse.json({ 
        success: false, 
        message: 'You have already paid for this month.' 
      }, { status: 400 });
    }

    // Fetch migration_mode setting
    const { data: migrationSetting } = await adminSupabase
      .from('system_settings')
      .select('value')
      .eq('key', 'migration_mode')
      .maybeSingle();

    const isMigrationMode = migrationSetting?.value === 'true' || migrationSetting?.value === true;

    // 3. Calculate amounts
    const prices = await fetchMilkPrices(adminSupabase, target_month);
    const daily_rate = calculateDailyRate(quantity, prices);
    
    // Calculate days to charge using billing.ts helper
    const targetDate = new Date(target_month);
    const endOfMonth = new Date(targetDate.getFullYear(), targetDate.getMonth() + 1, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let startDateForCalculationStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth()+1).padStart(2, '0')}-01`;

    if (isMigrationMode) {
      // In Migration Mode, full-month billing applies for the entire billing month (Day 1 to Month End)
      startDateForCalculationStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth()+1).padStart(2, '0')}-01`;
    } else if (existingSub.plan_type === 'trial' && existingSub.end_date) {
      // Upgrade from trial: start from day after trial ends
      const trialEnd = new Date(existingSub.end_date);
      const standardStart = new Date(trialEnd);
      standardStart.setDate(standardStart.getDate() + 1);
      standardStart.setHours(0, 0, 0, 0);
      
      // Ensure we don't start before target month
      if (standardStart > targetDate) {
         startDateForCalculationStr = `${standardStart.getFullYear()}-${String(standardStart.getMonth()+1).padStart(2, '0')}-${String(standardStart.getDate()).padStart(2, '0')}`;
      }
    } else {
      const earliestStr = getEarliestStartDateStr();
      const endOfMonthStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth()+1).padStart(2, '0')}-${String(endOfMonth.getDate()).padStart(2, '0')}`;
      if (earliestStr >= target_month && earliestStr <= endOfMonthStr) {
        startDateForCalculationStr = earliestStr;
      }
    }

    // Safety net (covers trial upgrades too): never bill days before the earliest deliverable date
    if (!isMigrationMode) {
      const earliestAllStr = getEarliestStartDateStr();
      const monthEndStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth()+1).padStart(2, '0')}-${String(endOfMonth.getDate()).padStart(2, '0')}`;
      if (earliestAllStr > startDateForCalculationStr && earliestAllStr <= monthEndStr) {
        startDateForCalculationStr = earliestAllStr;
      } else if (earliestAllStr > monthEndStr) {
        // Target month already over → no deliverable days left (matches client: 0 days)
        startDateForCalculationStr = earliestAllStr;
      }
    }

    const excludedDatesSet = new Set<string>(excluded_dates || []);
    let monthly_amount = calculateProRataAmount(daily_rate, startDateForCalculationStr, excludedDatesSet);
    
    // Check if the start date is in a future month relative to target_month, then zero it out
    const startObj = new Date(startDateForCalculationStr);
    if (startObj > endOfMonth) {
      monthly_amount = 0;
    }

    // Fetch unapplied adjustments to apply as carry-forward (including customer-level referral credits)
    const { data: adjustments } = await supabase
      .from('billing_adjustments')
      .select('id, amount, adjustment_type, target_month')
      .or(`subscription_id.eq.${existingSub.id},customer_id.eq.${user.id}`)
      .eq('is_applied', false);

    const { data: extraMilkOrders } = await adminSupabase
      .from('extra_milk_orders')
      .select('id, charge_month, extra_litres, charge_amount, skip_credit_applied, net_charge_amount, status')
      .eq('subscription_id', existingSub.id)
      .eq('charge_month', target_month)
      .eq('status', 'confirmed');

    const carryInBalance = calculateCarryForwardCreditBalance(adjustments || [], extraMilkOrders || [], target_month);
    const extraMilkCharges = sumExtraMilkNetCharges(extraMilkOrders || [], target_month);
    const net_due = Math.max(0, calculateNetDueFromCredits(monthly_amount, carryInBalance, extraMilkCharges));

    // 4. Create Razorpay order if gateway is configured and net_due > 0
    let razorpay_order_id = null;
    
    if (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET && net_due > 0) {
      const razorpay = new Razorpay({
        key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET,
      });

      const orderOptions = {
        amount: Math.round(net_due * 100),
        currency: "INR",
        receipt: `rcpt_rnw_${user.id.slice(0, 8)}_${Date.now()}`,
        notes: {
          customer_id: user.id,
          subscription_id: existingSub.id,
          target_month: target_month
        }
      };

      const order = await razorpay.orders.create(orderOptions);
      razorpay_order_id = order.id;
    }

    // NOTE: Do NOT mark adjustments as is_applied here.
    // They are only marked after Razorpay confirms payment in /api/payments/verify.
    // This prevents credit burn on abandoned checkout.
    const adjustment_ids = (adjustments || []).map((a: any) => a.id);

    // 5. Update Subscription (just in case they changed the quantity)
    const updatePayload: any = {
      quantity_litres: quantity,
      daily_rate: daily_rate,
      status: 'active', // ensure it's active
      plan_type: 'standard',
      end_date: null,
      updated_at: new Date().toISOString()
    };

    if (razorpay_order_id) {
      updatePayload.razorpay_subscription_id = razorpay_order_id;
    }

    if (existingSub.plan_type === 'trial' && existingSub.end_date) {
      const trialEnd = new Date(existingSub.end_date);
      const standardStart = new Date(trialEnd);
      standardStart.setDate(standardStart.getDate() + 1);
      updatePayload.start_date = standardStart.toISOString().split('T')[0];
    }

    await adminSupabase
      .from('subscriptions')
      .update(updatePayload)
      .eq('id', existingSub.id);

    // 6. UPSERT billing_month (it will be pending_payment until webhook/frontend confirms)
    // Wait, the original system doesn't have a robust webhook for payment_status yet, 
    // it inserts as 'paid' directly if active, but let's assume it marks it paid for now for simplicity, 
    // or we just trust the frontend. Wait, in `api/subscription/new` it just creates the billing month.
    // The schema defaults `payment_status` to 'pending'. Wait, no, it defaults to what?
    // Let's explicitly set it to 'paid' here for the sake of the demo, or if they just create the order, we set to 'paid' when they actually verify.
    // The previous flow didn't verify payment on backend! The `api/subscription/new` created subscription and billing month right away!
    // Since I don't have a verification webhook ready, I'll create it with `payment_status = 'paid'` to match the original architecture's level of validation.
    
    if (existingBillingMonth) {
      await adminSupabase
        .from('billing_months')
        .update({
          quantity_litres: quantity,
          monthly_amount: monthly_amount,
          daily_rate: daily_rate,
          days_in_month: endOfMonth.getDate(),
          payment_status: 'pending',
          net_due: net_due
        })
        .eq('id', existingBillingMonth.id);
    } else {
      await adminSupabase
        .from('billing_months')
        .insert({
          subscription_id: existingSub.id,
          customer_id: user.id,
          billing_month: target_month,
          quantity_litres: quantity,
          monthly_amount: monthly_amount,
          daily_rate: daily_rate,
          days_in_month: endOfMonth.getDate(),
          payment_status: 'pending',
          net_due: net_due
        });
    }

    // 7. Save excluded dates (scoped strictly to target_month so other months & paid skips are untouched)
    const targetMonthPrefix = target_month.slice(0, 7); // e.g. "2026-12"
    const targetMonthStartStr = `${targetMonthPrefix}-01`;
    const targetMonthEndStr = `${targetMonthPrefix}-${String(endOfMonth.getDate()).padStart(2, '0')}`;
    const effectiveQty = Number(quantity) || Number(existingSub.quantity_litres) || 1;
    const validExcludedDates: string[] = Array.isArray(excluded_dates)
      ? excluded_dates.filter((dStr: string) => typeof dStr === 'string' && dStr >= targetMonthStartStr && dStr <= targetMonthEndStr)
      : [];
    const newExcludedSet = new Set<string>(validExcludedDates);

    // 7a. Clean up stale pre-scheduled skipped rows in daily_delivery_sheet FIRST (before deleting skip_requests FK)
    const [{ data: existingSheetRows }, { data: paidSkips }] = await Promise.all([
      adminSupabase
        .from('daily_delivery_sheet')
        .select('id, delivery_date, extra_litres, is_skip, is_vacation, is_extra, delivery_status')
        .eq('subscription_id', existingSub.id)
        .gte('delivery_date', targetMonthStartStr)
        .lte('delivery_date', targetMonthEndStr),
      adminSupabase
        .from('skip_requests')
        .select('skip_date')
        .eq('subscription_id', existingSub.id)
        .gt('credit_amount', 0)
        .eq('status', 'confirmed')
        .gte('skip_date', targetMonthStartStr)
        .lte('skip_date', targetMonthEndStr)
    ]);

    const paidSkipDateSet = new Set<string>((paidSkips || []).map((s: any) => s.skip_date));
    const existingSheetByDate = new Map<string, any>((existingSheetRows || []).map((r: any) => [r.delivery_date, r]));

    const staleSheetIdsToDelete: string[] = [];
    for (const row of (existingSheetRows || [])) {
      if (row.is_skip && !row.is_vacation && row.delivery_status === 'skipped' && !paidSkipDateSet.has(row.delivery_date)) {
        if (row.is_extra) {
          const extraL = Number(row.extra_litres || 0);
          await adminSupabase
            .from('daily_delivery_sheet')
            .update({
              is_skip: false,
              skip_id: null,
              delivery_status: 'pending',
              regular_litres: effectiveQty,
              total_litres: effectiveQty + extraL
            })
            .eq('id', row.id);
        } else if (!newExcludedSet.has(row.delivery_date)) {
          staleSheetIdsToDelete.push(row.id);
        } else {
          // Clear skip_id FK temporarily before replacing pre-scheduled skip_requests
          await adminSupabase
            .from('daily_delivery_sheet')
            .update({ skip_id: null })
            .eq('id', row.id);
        }
      }
    }
    if (staleSheetIdsToDelete.length > 0) {
      await adminSupabase
        .from('daily_delivery_sheet')
        .delete()
        .in('id', staleSheetIdsToDelete);
    }

    // 7b. Replace excluded dates & pre-scheduled (credit_amount = 0) skips for this target month only
    await adminSupabase
      .from('subscription_excluded_dates')
      .delete()
      .eq('subscription_id', existingSub.id)
      .gte('excluded_date', targetMonthStartStr)
      .lte('excluded_date', targetMonthEndStr);

    await adminSupabase
      .from('skip_requests')
      .delete()
      .eq('subscription_id', existingSub.id)
      .eq('credit_amount', 0)
      .gte('skip_date', targetMonthStartStr)
      .lte('skip_date', targetMonthEndStr);

    if (validExcludedDates.length > 0) {
      const excludedDatesRecords = validExcludedDates.map((dStr: string) => ({
        subscription_id: existingSub.id,
        customer_id: user.id,
        excluded_date: dStr
      }));
      await adminSupabase
        .from('subscription_excluded_dates')
        .insert(excludedDatesRecords);

      // Sync to skip_requests so customer sees them in Skip List and delivery sheet generator picks them up
      // Note: credit_amount is 0 because the monthly amount was already discounted upfront
      const skipRecords = validExcludedDates.map((dStr: string) => ({
        subscription_id: existingSub.id,
        customer_id: user.id,
        skip_date: dStr,
        deadline: new Date(`${dStr}T00:00:00Z`).toISOString(),
        status: 'confirmed',
        credit_amount: 0,
        credit_month: `${dStr.slice(0, 7)}-01`
      }));
      const { data: upsertedSkips } = await adminSupabase
        .from('skip_requests')
        .upsert(skipRecords, { onConflict: 'subscription_id,skip_date' })
        .select('id, skip_date');

      // Only update daily_delivery_sheet rows that ALREADY exist for this date (do not pre-create unpaid future rows)
      const skipIdByDate = new Map<string, string>((upsertedSkips || []).map((s: any) => [s.skip_date, s.id]));
      for (const dStr of validExcludedDates) {
        const existingRow = existingSheetByDate.get(dStr);
        if (existingRow && !staleSheetIdsToDelete.includes(existingRow.id)) {
          const extraL = Number(existingRow.extra_litres || 0);
          await adminSupabase
            .from('daily_delivery_sheet')
            .update({
              is_skip: true,
              skip_id: skipIdByDate.get(dStr) || null,
              regular_litres: 0,
              total_litres: extraL,
              delivery_status: 'skipped'
            })
            .eq('id', existingRow.id);
        }
      }
    }

    // 8. Fetch the billing_month_id to return to the frontend
    const { data: bMonthData } = await adminSupabase
      .from('billing_months')
      .select('id')
      .eq('subscription_id', existingSub.id)
      .eq('billing_month', target_month)
      .single();

    return NextResponse.json({
      success: true,
      subscription_id: existingSub.id,
      monthly_amount: monthly_amount,
      daily_rate: daily_rate,
      razorpay_order_id: razorpay_order_id,
      key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
      billing_month_id: bMonthData?.id,
      adjustment_ids: adjustment_ids,
      carry_in_balance: carryInBalance,
      net_due: net_due
    });

  } catch (err: any) {
    console.error('Renew subscription exception:', err);
    return NextResponse.json({ success: false, message: 'Internal Server Error' }, { status: 500 });
  }
}
