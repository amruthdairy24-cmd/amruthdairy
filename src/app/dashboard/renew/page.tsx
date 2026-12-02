'use client'

import Script from 'next/script'

import React, { useState, useEffect, Suspense, useMemo, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, CheckCircle, Calendar, ShieldCheck, ChevronDown } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import SubscriptionCalendar from '@/components/SubscriptionCalendar'
import { calculateDailyRate, fetchMilkPricesClient, calculateNetDueFromCredits } from '@/lib/billing'
import { ALLOWED_QUANTITIES } from '@/lib/constants'
import { cn, getEarliestStartDateStr } from '@/lib/utils'
import toast from 'react-hot-toast'
import { useDashboardData } from '@/contexts/DashboardDataContext'

function getLocalYYYYMMDD(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface RenewData {
  success: boolean;
  message?: string;
  previousMonth: {
    quantity_litres: number;
    daily_rate: number;
    excluded_dates: string[];
  };
  upcoming_adjustments: any[];
}

function RenewContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const targetMonth = searchParams.get('month')
  
  const { data: dashboardData, loading: contextLoading, refetch } = useDashboardData()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<RenewData | null>(null)
  const [quantity, setQuantity] = useState<number>(1)
  const [excludedDates, setExcludedDates] = useState<string[]>([])
  const [showCalendar, setShowCalendar] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false)
  const toastShownRef = useRef(false)
  const [milkPrices, setMilkPrices] = useState<Record<string, number>>({})

  const now = useMemo(() => new Date(), []);
  const currentMonthNum = now.getMonth() + 1;
  const currentYearNum = now.getFullYear();
  const nextMonthNum = currentMonthNum === 12 ? 1 : currentMonthNum + 1;
  const nextMonthYearNum = currentMonthNum === 12 ? currentYearNum + 1 : currentYearNum;

  const currentMonthStr = `${currentYearNum}-${String(currentMonthNum).padStart(2, '0')}-01`;
  const nextMonthStr = `${nextMonthYearNum}-${String(nextMonthNum).padStart(2, '0')}-01`;

  const currentMonthName = useMemo(() => new Date(currentYearNum, currentMonthNum - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }), [currentYearNum, currentMonthNum]);
  const nextMonthName = useMemo(() => new Date(nextMonthYearNum, nextMonthNum - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }), [nextMonthYearNum, nextMonthNum]);
  const nextMonthShortName = useMemo(() => new Date(nextMonthYearNum, nextMonthNum - 1, 1).toLocaleDateString('en-IN', { month: 'short' }), [nextMonthYearNum, nextMonthNum]);

  // Parse the target month for display
  const targetDate = useMemo(() => {
    if (targetMonth) return new Date(targetMonth);
    const d = new Date();
    if (d.getDate() >= 25) {
      d.setMonth(d.getMonth() + 1);
      d.setDate(1);
    }
    return d;
  }, [targetMonth]);
  const monthName = targetDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const isTargetNextMonth = getLocalYYYYMMDD(targetDate).slice(0, 7) === nextMonthStr.slice(0, 7);

  useEffect(() => {
    async function loadPrice() {
      const prices = await fetchMilkPricesClient(targetDate)
      setMilkPrices(prices)
    }
    loadPrice()
  }, [targetDate])
  
  useEffect(() => {
    if (dashboardData) {
      if (dashboardData.subscription) {
        setData({
          success: true,
          previousMonth: {
            quantity_litres: dashboardData.subscription.quantity_litres,
            daily_rate: dashboardData.subscription.daily_rate,
            excluded_dates: dashboardData.excluded_dates || []
          },
          upcoming_adjustments: dashboardData.upcoming_adjustments || []
        })
        setQuantity(dashboardData.subscription.quantity_litres)
        
        const pastExcluded: string[] = dashboardData.excluded_dates || [];
        const initialDates: string[] = [];

        if (pastExcluded.length > 0) {
          const targetYear = targetDate.getFullYear();
          const targetMon = targetDate.getMonth();
          const targetPrefix = `${targetYear}-${String(targetMon + 1).padStart(2, '0')}-`;
          const daysInTargetMonth = new Date(targetYear, targetMon + 1, 0).getDate();

          // If customer already selected excluded dates specifically for this target month, use them
          // (guard against accidentally pre-excluding the entire month)
          const existingInTarget = pastExcluded.filter(dStr => dStr.startsWith(targetPrefix));
          if (existingInTarget.length > 0 && existingInTarget.length < daysInTargetMonth) {
            initialDates.push(...existingInTarget);
          } else {
            // Only carry over genuine recurring weekday patterns (e.g. every Sunday or Sat+Sun):
            // a weekday must appear >= 3 times in previous excluded dates, and at most 3 weekdays
            // can be auto-pre-filled (prevents a 1-week vacation from excluding all 31 days).
            const weekdayCounts = new Map<number, number>();
            pastExcluded.forEach(dStr => {
              const [py, pm, pd] = dStr.split('-').map(Number);
              if (py && pm && pd) {
                const dow = new Date(py, pm - 1, pd).getDay();
                weekdayCounts.set(dow, (weekdayCounts.get(dow) || 0) + 1);
              }
            });

            const recurringWeekdays = new Set<number>();
            weekdayCounts.forEach((count, dow) => {
              if (count >= 3) recurringWeekdays.add(dow);
            });

            if (recurringWeekdays.size > 0 && recurringWeekdays.size <= 3) {
              const start = new Date(targetYear, targetMon, 1);
              const end = new Date(targetYear, targetMon + 1, 0);
              const current = new Date(start);
              while (current <= end) {
                if (recurringWeekdays.has(current.getDay())) {
                  initialDates.push(getLocalYYYYMMDD(current));
                }
                current.setDate(current.getDate() + 1);
              }
            }
          }
        }
        
        setExcludedDates(initialDates)
        
        if (!toastShownRef.current) {
          toast('We have pre-filled your plan from last month. You can adjust it below if needed.', {
            icon: 'ℹ️',
            duration: 5000
          })
          toastShownRef.current = true
        }
        setLoading(false)
      } else {
        router.push('/dashboard')
      }
    } else if (!contextLoading) {
      setLoading(false)
    }
  }, [dashboardData, contextLoading, router, targetDate])

  const isMigrationMode = dashboardData?.migration_mode || false;

  const calendarStartDate = useMemo(() => {
    const [y, m] = getLocalYYYYMMDD(targetDate).split('-').map(Number);
    let startDateForCalculation = new Date(y, m - 1, 1);
    
    if (isMigrationMode) {
      return startDateForCalculation;
    }

    if (dashboardData?.subscription?.plan_type === 'trial' && dashboardData?.subscription?.end_date) {
      const trialEnd = new Date(dashboardData.subscription.end_date);
      startDateForCalculation = new Date(trialEnd);
      startDateForCalculation.setDate(startDateForCalculation.getDate() + 1);
      startDateForCalculation.setHours(0, 0, 0, 0);
      // Never bill days before month start or before the earliest deliverable date
      const monthStartTrial = new Date(y, m - 1, 1);
      if (startDateForCalculation < monthStartTrial) startDateForCalculation = monthStartTrial;
      const [ety, etm, etd] = getEarliestStartDateStr().split('-').map(Number);
      const earliestTrial = new Date(ety, etm - 1, etd);
      if (startDateForCalculation < earliestTrial) startDateForCalculation = earliestTrial;
    } else {
      const earliestStr = getEarliestStartDateStr(); // YYYY-MM-DD in IST
      const targetMonthStr = `${y}-${String(m).padStart(2, '0')}-01`;
      const endOfMonthStr = `${y}-${String(m).padStart(2, '0')}-${new Date(y, m, 0).getDate()}`;
      
      // If earliest delivery start date falls in target month, calculation MUST start from earliestStr!
      if (earliestStr >= targetMonthStr && earliestStr <= endOfMonthStr) {
        const [ey, em, ed] = earliestStr.split('-').map(Number);
        startDateForCalculation = new Date(ey, em - 1, ed);
      } else if (earliestStr > endOfMonthStr) {
        // Target month has completely passed
        const [ey, em, ed] = endOfMonthStr.split('-').map(Number);
        startDateForCalculation = new Date(ey, em - 1, ed + 1);
      }
    }
    return startDateForCalculation;
  }, [targetDate, dashboardData, isMigrationMode]);

  const calculateRemainingDays = () => {
    const [y, m] = getLocalYYYYMMDD(targetDate).split('-').map(Number);
    const end = new Date(y, m, 0); // last day of month
    
    let days = end.getDate();
    const startDateForCalculation = calendarStartDate;

    if (startDateForCalculation <= end) {
      const startDay = startDateForCalculation.getDate();
      days = end.getDate() - startDay + 1;
    } else {
      days = 0;
    }
    
    // Now subtract the excluded dates that fall within the remaining period
    let finalDays = days;
    if (excludedDates.length > 0) {
      let current = new Date(startDateForCalculation);
      while (current <= end) {
        const dStr = getLocalYYYYMMDD(current);
        if (excludedDates.includes(dStr)) {
          finalDays--;
        }
        current.setDate(current.getDate() + 1);
      }
    }
    
    return Math.max(0, finalDays);
  }

  const daysToCharge = calculateRemainingDays();
  const dailyRate = Object.keys(milkPrices).length > 0 ? calculateDailyRate(quantity, milkPrices) : (data?.previousMonth?.daily_rate || 20); 
  const totalAmount = dailyRate * daysToCharge;
  
  const pendingCharges = dashboardData?.next_month_summary?.total_pending_charges || 0;
  const creditBalance = dashboardData?.next_month_summary?.credit_remaining ?? dashboardData?.next_month_summary?.total_credit_balance ?? 0;
  const netDue = Math.max(0, calculateNetDueFromCredits(totalAmount, creditBalance, pendingCharges));

  const handlePayment = async () => {
    setIsProcessing(true)
    try {
      const formattedTargetMonth = getLocalYYYYMMDD(targetDate);
      const res = await fetch('/api/subscription/renew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          target_month: formattedTargetMonth,
          quantity: quantity,
          excluded_dates: excludedDates
        })
      })
      const json = await res.json()
      
      if (!json.success) {
        toast.error(json.message || 'Failed to initialize renewal')
        setIsProcessing(false)
        return
      }

      if (json.razorpay_order_id) {
        if (typeof window === 'undefined' || !(window as any).Razorpay) {
          toast.error('Payment gateway SDK failed to load. Please check your internet connection and refresh the page.')
          setIsProcessing(false)
          return
        }

        const options = {
          key: json.key_id,
          amount: Math.round((json.net_due !== undefined ? json.net_due : netDue) * 100),
          currency: "INR",
          name: "Amruth Dairy Farm",
          description: `Renewal for ${monthName}`,
          order_id: json.razorpay_order_id,
          handler: async function (response: any) {
            try {
              const verifyRes = await fetch('/api/payments/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_signature: response.razorpay_signature,
                  billing_month_id: json.billing_month_id,
                  adjustment_ids: json.adjustment_ids,
                  target_month: formattedTargetMonth
                })
              });
              const verifyData = await verifyRes.json();
              if (verifyData.success) {
                toast.success('Payment successful! Subscription renewed.')
                await refetch()
                router.push('/dashboard')
              } else {
                toast.error(verifyData.message || 'Payment verification failed.')
                setIsProcessing(false)
              }
            } catch (err) {
              toast.error('Payment verification error.')
              setIsProcessing(false)
            }
          },
          prefill: {
            name: "Customer",
          },
          theme: {
            color: "#059669" // Emerald 600
          },
          config: {
            display: {
              blocks: {
                upi: {
                  name: "Pay via UPI (GPay / PhonePe / Paytm)",
                  instruments: [{ method: "upi" }]
                },
                other: {
                  name: "Other Payment Modes",
                  instruments: [
                    { method: "card" },
                    { method: "netbanking" },
                    { method: "wallet" }
                  ]
                }
              },
              sequence: ["block.upi", "block.other"],
              preferences: {
                show_default_blocks: true
              }
            }
          },
          modal: {
            ondismiss: function() {
              setIsProcessing(false)
            }
          }
        };

        const razorpay = new (window as any).Razorpay(options)
        razorpay.open()
      } else {
        // If razorpay_order_id is null (e.g. net_due is ₹0 or running in test mode without gateway credentials)
        if (json.net_due === 0) {
          toast.success('Subscription renewed using available credits!')
        } else {
          toast.success('Subscription renewed successfully!')
        }
        await refetch()
        router.push('/dashboard')
      }
      
    } catch (err) {
      toast.error('Network error. Please try again.')
      setIsProcessing(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />
      <Link href="/dashboard" className="inline-flex items-center gap-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white transition-colors text-sm font-bold">
        <ArrowLeft size={16} /> Back to Dashboard
      </Link>

      <div className="bg-white dark:bg-slate-900 border border-border/50 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="w-14 h-14 bg-amber-100 dark:bg-amber-900/30 text-amber-600 rounded-2xl flex items-center justify-center mb-6">
          <Calendar size={28} />
        </div>
        
        <h1 className="text-2xl font-black text-slate-900 dark:text-white mb-2">
          {searchParams.get('upgrade') === 'true' ? 'Upgrade to Standard Monthly Plan' : `Renew for ${monthName}`}
        </h1>
        <p className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-6">
          Review your plan details for {monthName}. You can adjust your daily quantity below.
        </p>

        {/* Month Selector: Active from 25th of month */}
        {now.getDate() >= 25 && (
          <div className="mb-8 p-1.5 bg-slate-100 dark:bg-slate-800/70 rounded-2xl flex items-center gap-2 border border-slate-200/80 dark:border-slate-700/60 shadow-xs">
            <button
              type="button"
              onClick={() => router.replace(`/dashboard/renew?month=${nextMonthStr}${searchParams.get('upgrade') ? '&upgrade=true' : ''}`)}
              className={cn(
                "flex-1 py-3 px-3.5 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 cursor-pointer border-none",
                isTargetNextMonth
                  ? "bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-sm ring-1 ring-amber-500/20"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <span className="font-extrabold flex items-center gap-1.5">
                {nextMonthName}
                <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 uppercase tracking-wider font-black">Next Month</span>
              </span>
              <span className="text-[10px] font-medium opacity-75">Deliveries start 1st {nextMonthShortName}</span>
            </button>
            <button
              type="button"
              onClick={() => router.replace(`/dashboard/renew?month=${currentMonthStr}${searchParams.get('upgrade') ? '&upgrade=true' : ''}`)}
              className={cn(
                "flex-1 py-3 px-3.5 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 cursor-pointer border-none",
                !isTargetNextMonth
                  ? "bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-sm ring-1 ring-amber-500/20"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <span className="font-extrabold">{currentMonthName}</span>
              <span className="text-[10px] font-medium opacity-75">Remaining days of current month</span>
            </button>
          </div>
        )}

        {/* Quantity Selector */}
        <div className="space-y-4 mb-8">
          <label className="block text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wide">
            Daily Milk Quantity
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {ALLOWED_QUANTITIES.map((vol) => (
              <button
                key={vol}
                onClick={() => setQuantity(vol)}
                className={cn(
                  "h-14 rounded-xl font-black text-sm border-2 transition-all flex items-center justify-center gap-2",
                  quantity === vol
                    ? "border-amber-500 bg-amber-50 dark:bg-amber-900/10 text-amber-600"
                    : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-amber-200 dark:hover:border-amber-800"
                )}
              >
                {quantity === vol && <CheckCircle size={16} />}
                {vol} L
              </button>
            ))}
          </div>
        </div>

        {/* Day Picker Calendar Toggle */}
        <div className="space-y-4 mb-8">
          <label className="block text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wide">
            Delivery Days
          </label>
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => setShowCalendar(!showCalendar)}
              className="w-full h-14 px-5 bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 hover:border-blue-300 rounded-2xl flex items-center justify-between transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                  <Calendar size={14} />
                </div>
                <div className="flex flex-col items-start">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Customize Delivery Days</span>
                  <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    {excludedDates.length === 0 ? "Everyday Delivery" : `${excludedDates.length} Days Excluded`}
                  </span>
                </div>
              </div>
              <ChevronDown className={cn("text-slate-400 dark:text-slate-500 transition-transform", showCalendar && "rotate-180")} size={16} />
            </button>

            <AnimatePresence>
              {showCalendar && (
                <motion.div
                  initial={{ opacity: 0, y: -10, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto' }}
                  exit={{ opacity: 0, y: -10, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="py-2">
                    <SubscriptionCalendar
                      startDate={getLocalYYYYMMDD(calendarStartDate)}
                      onExcludedDatesChange={setExcludedDates}
                      initialExcludedDates={excludedDates}
                      maxMonthsAhead={1}
                      quantity={quantity}
                      onMonthAvailabilityChange={() => {}}
                      onDeliveryDaysChange={() => {}}
                      isMigrationMode={isMigrationMode}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Calculation Box */}
        <div className="bg-slate-50 dark:bg-slate-950 rounded-xl p-5 space-y-4 mb-8">
          <div className="flex justify-between items-center text-sm font-semibold text-slate-600 dark:text-slate-400">
            <span>Daily Rate ({quantity}L)</span>
            <span>₹{dailyRate.toFixed(2)} / day</span>
          </div>
          <div className="flex justify-between items-center text-sm font-semibold text-slate-600 dark:text-slate-400">
            <span>Billing Days</span>
            <span>{daysToCharge} days</span>
          </div>
          <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
            <span className="font-medium">Total Excluded Days</span>
            <span className="font-bold text-slate-800 dark:text-slate-200">{excludedDates.length} days</span>
          </div>
          
          <div className="flex justify-between items-center text-slate-600 dark:text-slate-400 font-semibold border-t border-slate-200/60 dark:border-slate-800/60 pt-3">
            <span>Base Plan Amount</span>
            <span>₹{totalAmount.toFixed(2)}</span>
          </div>
          
          {pendingCharges > 0 && (
            <div className="flex justify-between items-center text-amber-600 dark:text-amber-400 font-semibold">
              <span className="font-medium">Pending Charges / Dues</span>
              <span className="font-bold">+₹{pendingCharges.toFixed(2)}</span>
            </div>
          )}
          
          {creditBalance > 0 && (
            <div className="flex justify-between items-center text-emerald-600 dark:text-emerald-400 font-semibold">
              <span className="font-medium">Credit Balance</span>
              <span className="font-bold">-₹{creditBalance.toFixed(2)}</span>
            </div>
          )}
          
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center">
            <span className="font-extrabold text-slate-900 dark:text-white">Net Due Amount</span>
            <span className="text-xl font-black text-slate-900 dark:text-white font-display">₹{netDue.toFixed(2)}</span>
          </div>
        </div>

        <button
          onClick={handlePayment}
          disabled={isProcessing}
          className="w-full h-14 bg-[#014DA4] hover:bg-[#014DA4]/90 text-white rounded-xl font-black text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {isProcessing ? (
            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <>
              <ShieldCheck size={18} />
              Proceed to Payment
            </>
          )}
        </button>
        <p className="text-[11px] text-center font-semibold text-slate-400 mt-4 flex items-center justify-center gap-1">
          <ShieldCheck size={12} /> Secure Razorpay Checkout
        </p>
      </div>
    </div>
  )
}

export default function RenewPage() {
  return (
    <Suspense fallback={<div className="flex justify-center p-8"><div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin"/></div>}>
      <RenewContent />
    </Suspense>
  )
}
