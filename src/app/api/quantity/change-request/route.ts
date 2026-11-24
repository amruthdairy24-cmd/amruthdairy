import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { fetchMilkPrices, calculateDailyRate, calculateMonthlyAmount, resolveSubscriptionState } from '@/lib/billing';
import { ALLOWED_QUANTITIES } from '@/lib/constants';
import { formatInTimeZone } from 'date-fns-tz';

const adminSupabase = createAdminClient();

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const { new_quantity } = await request.json();

    if (!new_quantity) {
      return NextResponse.json({ success: false, message: 'new_quantity is required' }, { status: 400 });
    }

    if (!ALLOWED_QUANTITIES.includes(new_quantity as any)) {
      return NextResponse.json({ success: false, message: 'Invalid quantity amount' }, { status: 400 });
    }

    // Get subscription
    const { data: subscription } = await adminSupabase
      .from('subscriptions')
      .select('*')
      .eq('customer_id', user.id)
      .maybeSingle();

    if (!subscription) {
      return NextResponse.json({ success: false, message: 'Active subscription not found' }, { status: 400 });
    }

    // CHECK CURRENT MONTH COVERAGE USING CANONICAL RESOLVER
    const now = new Date();
    const istYear = parseInt(formatInTimeZone(now, 'Asia/Kolkata', 'yyyy'));
    const istMonth = parseInt(formatInTimeZone(now, 'Asia/Kolkata', 'MM'));
    const formattedCurrentMonth = `${istYear}-${String(istMonth).padStart(2, '0')}-01`;
    const todayStr = formatInTimeZone(now, 'Asia/Kolkata', 'yyyy-MM-dd');

    const { data: currentMonthBilling } = await adminSupabase
      .from('billing_months')
      .select('id, payment_status')
      .eq('subscription_id', subscription.id)
      .eq('billing_month', formattedCurrentMonth)
      .maybeSingle();

    const { data: latestPaidMonth } = await adminSupabase
      .from('billing_months')
      .select('billing_month')
      .eq('subscription_id', subscription.id)
      .eq('payment_status', 'paid')
      .order('billing_month', { ascending: false })
      .limit(1)
      .maybeSingle();

    const coverage = resolveSubscriptionState({
      subscription,
      currentMonthBilling,
      latestPaidMonth: latestPaidMonth?.billing_month || null,
      currentBillingMonthStr: formattedCurrentMonth,
      currentDateStr: todayStr
    });

    if (!coverage.isCovered) {
      const msg = (coverage.state === 'UNRENEWED_ELIGIBLE' || coverage.state === 'PAYMENT_PENDING')
        ? 'Your subscription is pending renewal for this month. Please renew your subscription to update daily quantity.'
        : 'You cannot update daily quantity for an un-covered or inactive subscription period.';
      return NextResponse.json({ success: false, message: msg }, { status: 400 });
    }

    // 5. VALIDATE
    if (new_quantity === subscription.quantity_litres) {
      return NextResponse.json({ success: false, message: 'New quantity is the same as current quantity' }, { status: 400 });
    }

    // 6. effective_month = first day of NEXT month (quantity changes NEVER apply to current month)
    const effectiveDateObj = new Date();
    effectiveDateObj.setMonth(effectiveDateObj.getMonth() + 1);
    effectiveDateObj.setDate(1);
    const effective_month = effectiveDateObj.toISOString().split('T')[0];
    const effectiveYear = effectiveDateObj.getFullYear();
    const effectiveMonth = effectiveDateObj.getMonth() + 1;

    // 7. Calculate new pricing using admin-managed price
    const prices = await fetchMilkPrices(adminSupabase, effective_month);
    const new_daily_rate = calculateDailyRate(new_quantity, prices);
    const new_monthly_amount = calculateMonthlyAmount(new_daily_rate, effectiveYear, effectiveMonth);

    // FIX C9: Check for existing pending quantity change for same subscription + effective month
    // If one exists, update it (prevents double capacity booking and duplicate records)
    const { data: existingChange } = await adminSupabase
      .from('quantity_changes')
      .select('id, to_quantity, from_quantity')
      .eq('subscription_id', subscription.id)
      .eq('effective_month', effective_month)
      .eq('status', 'pending')
      .maybeSingle();

    if (existingChange) {
      // Release the old capacity delta, then book the new delta
      const oldExtra = existingChange.to_quantity - existingChange.from_quantity;
      const newExtra = new_quantity - subscription.quantity_litres;
      const capacityDelta = newExtra - oldExtra; // net change vs what was already booked

      if (capacityDelta !== 0) {
        const { data: capacityOk } = await adminSupabase.rpc('book_recurring_capacity', {
          p_start_date: effective_month,
          p_litres: capacityDelta
        });
        if (!capacityOk) {
          return NextResponse.json({
            success: false,
            capacity_full: true,
            message: `Sorry! Insufficient capacity for next month.`
          }, { status: 400 });
        }
      }

      // Update existing record instead of inserting a new one
      await adminSupabase
        .from('quantity_changes')
        .update({
          to_quantity: new_quantity,
          new_monthly_amount: new_monthly_amount,
          new_daily_rate: new_daily_rate
        })
        .eq('id', existingChange.id);

      await adminSupabase
        .from('subscriptions')
        .update({ next_month_quantity_litres: new_quantity })
        .eq('id', subscription.id);

      return NextResponse.json({
        success: true,
        current_quantity: subscription.quantity_litres,
        new_quantity: new_quantity,
        effective_from: new Date(effective_month).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
        new_monthly_amount: new_monthly_amount,
        message: `Quantity change updated to ${new_quantity}L from ${new Date(effective_month).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}.`
      });
    }

    // No existing change — book capacity and insert new record
    // 8. Secure capacity for next month if quantity changing
    const extra_needed = new_quantity - subscription.quantity_litres;
    if (extra_needed !== 0) {
      const { data: bookingSuccess, error: bookingError } = await adminSupabase.rpc('book_recurring_capacity', {
        p_start_date: effective_month,
        p_litres: extra_needed
      });

      if (bookingError || !bookingSuccess) {
        const direction = extra_needed > 0 ? `increase by ${extra_needed}L` : `decrease by ${Math.abs(extra_needed)}L`;
        return NextResponse.json({
          success: false,
          capacity_full: true,
          message: `Sorry! Insufficient capacity for next month. Cannot ${direction}.`
        }, { status: 400 });
      }
    }

    // 9. INSERT quantity_changes (using adminClient — RLS requires it)
    const { error: insertError } = await adminSupabase
      .from('quantity_changes')
      .insert({
        subscription_id: subscription.id,
        customer_id: user.id,
        from_quantity: subscription.quantity_litres,
        to_quantity: new_quantity,
        new_monthly_amount: new_monthly_amount,
        new_daily_rate: new_daily_rate,
        effective_month: effective_month,
        status: 'pending'
      });

    if (insertError) {
      console.error('Quantity change error:', insertError.message);
      return NextResponse.json({ success: false, message: 'Failed to request quantity change' }, { status: 500 });
    }

    // 10. UPDATE subscriptions.next_month_quantity_litres (using adminClient)
    await adminSupabase
      .from('subscriptions')
      .update({ next_month_quantity_litres: new_quantity })
      .eq('id', subscription.id);

    return NextResponse.json({
      success: true,
      current_quantity: subscription.quantity_litres,
      new_quantity: new_quantity,
      effective_from: new Date(effective_month).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      new_monthly_amount: new_monthly_amount,
      message: `Quantity change to ${new_quantity}L confirmed from ${new Date(effective_month).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}. New monthly: ₹${new_monthly_amount}`
    });

  } catch (err: any) {
    console.error('Quantity change exception:', err);
    return NextResponse.json({ success: false, message: 'Internal Server Error' }, { status: 500 });
  }
}
