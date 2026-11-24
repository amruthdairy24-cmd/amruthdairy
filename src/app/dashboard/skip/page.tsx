'use client'

import { useState } from 'react'
import { SkipForward, CalendarDays, AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Calendar } from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { cn } from '@/lib/utils'
import { motion } from 'framer-motion'
import Link from 'next/link'
import { Modal } from '@/components/ui'
import { useDashboardData } from '@/contexts/DashboardDataContext'
import toast from 'react-hot-toast'

  
const getLocalISODate = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const parseLocalISODate = (dateStr: string) => {
  const [year, month, day] = dateStr.split('-').map(Number)
  return new Date(year, month - 1, day)
}

const getDateRange = (startDate: string, endDate: string) => {
  const [from, to] = startDate <= endDate ? [startDate, endDate] : [endDate, startDate]
  const dates: string[] = []
  const cursor = parseLocalISODate(from)
  const last = parseLocalISODate(to)

  while (cursor <= last) {
    dates.push(getLocalISODate(cursor))
    cursor.setDate(cursor.getDate() + 1)
  }

  return dates
}

const formatDateRangeLabel = (startDate: string, endDate: string | '') => {
  const start = parseLocalISODate(startDate)
  if (!endDate) {
    return start.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  }

  const end = parseLocalISODate(endDate)
  return `${start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} - ${end.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

const isSkipCancellable = (skipDateStr: string) => {
  const skipDate = new Date(skipDateStr)
  skipDate.setHours(0, 0, 0, 0)
  
  const deadline = new Date(skipDate)
  deadline.setDate(deadline.getDate() - 1)
  deadline.setHours(21, 0, 0, 0) // 9:00 PM preceding night
  
  return new Date() < deadline
}

// Animation configurations
const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
    },
  },
} as const

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  show: {
    opacity: 1,
    y: 0,
    transition: {
      type: 'spring',
      stiffness: 260,
      damping: 24
    }
  },
} as const

export default function SkipDayPage() {
  const { data, loading: contextLoading, refetch } = useDashboardData()
  
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  
  const [selectedDate, setSelectedDate] = useState('')
  const [selectedEndDate, setSelectedEndDate] = useState('')
  const subscription = data?.subscription ?? null
  const upcomingSkips = data?.upcoming_skips || []
  const latestPaidMonth = data?.latest_paid_month || null

  const [currentWeekOffset, setCurrentWeekOffset] = useState(0)
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const [cancelDate, setCancelDate] = useState<string | null>(null)


  const pageLoading = contextLoading && !data

  async function loadData() {
    await refetch()
  }

  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(0, 0, 0, 0)

  const maxDate = new Date()
  
  if (latestPaidMonth) {
    maxDate.setDate(maxDate.getDate() + 14) // default 14 days ahead
    const paidMonthDate = new Date(latestPaidMonth);
    const endOfPaidMonth = new Date(paidMonthDate.getFullYear(), paidMonthDate.getMonth() + 1, 0);
    if (maxDate > endOfPaidMonth) {
      maxDate.setTime(endOfPaidMonth.getTime());
    }
  } else {
    // If there is no paid month, they cannot skip any dates
    maxDate.setDate(maxDate.getDate() - 1);
  }

  const nowIST = formatInTimeZone(new Date(), 'Asia/Kolkata', 'HH')
  const isCutoffPassed = parseInt(nowIST, 10) >= 21

  const skipDatesSet = new Set(upcomingSkips.map(s => s.skip_date))
  const selectedDates = selectedDate ? getDateRange(selectedDate, selectedEndDate || selectedDate) : []
  const selectedRangeLabel = selectedDate ? formatDateRangeLabel(selectedDate, selectedEndDate) : ''

  // Generate 7 days for the date picker based on offset
  const pickerDays = []
  const startDay = new Date(tomorrow)
  startDay.setDate(startDay.getDate() + currentWeekOffset * 7)
  
  for (let i = 0; i < 7; i++) {
    const d = new Date(startDay)
    d.setDate(d.getDate() + i)
    if (d <= maxDate) {
      pickerDays.push(d)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedDate) {
      setError('Please select a date or date range')
      return
    }

    if (selectedDates.some(dateStr => skipDatesSet.has(dateStr))) {
      setError('One or more selected dates are already skipped')
      return
    }

    setError('')
    setSuccessMsg('')
    setIsConfirmOpen(true)
  }

  async function executeSkip() {
    if (!selectedDate) return

    setLoading(true)
    setError('')
    setSuccessMsg('')

    const results: string[] = []
    const errors: string[] = []

    try {
      for (const dateStr of selectedDates) {
        const res = await fetch('/api/skip/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ skip_date: dateStr })
        })
        const json = await res.json()

        if (json.success) {
          results.push(dateStr)
        } else {
          errors.push(`${dateStr}: ${json.message || 'Failed to process skip request'}`)
        }
      }

      if (results.length > 0) {
        const firstDate = parseLocalISODate(results[0]).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
        const lastDate = parseLocalISODate(results[results.length - 1]).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
        const msg = results.length === 1
          ? `Successfully skipped delivery for ${firstDate}`
          : `Successfully skipped ${results.length} delivery dates from ${firstDate} to ${lastDate}`
        setSuccessMsg(msg)
        toast.success(msg)
        setSelectedDate('')
        setSelectedEndDate('')
        await loadData()
      }

      if (errors.length > 0) {
        const errText = errors.join('\n')
        setError(errText)
        toast.error(errors[0])
      }

      setIsConfirmOpen(false)
    } catch {
      setError('Network error processing request')
      toast.error('Network error processing request')
      setIsConfirmOpen(false)
    } finally {
      setLoading(false)
    }
  }
  async function executeCancelSkip() {
    if (!cancelDate) return

    setLoading(true)
    setError('')
    setSuccessMsg('')

    try {
      const res = await fetch('/api/skip/request', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skip_date: cancelDate })
      })
      const json = await res.json()

      if (json.success) {
        const msg = `Successfully restored delivery for ${new Date(cancelDate).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}`
        setSuccessMsg(msg)
        toast.success(msg)
        setCancelDate(null)
        await loadData()
      } else {
        const errMsg = json.message || 'Failed to cancel skip request'
        setError(errMsg)
        toast.error(errMsg)
        setCancelDate(null)
      }
    } catch {
      setError('Network error processing request')
      setCancelDate(null)
    } finally {
      setLoading(false)
    }
  }

  if (pageLoading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-6 w-48 bg-slate-200 dark:bg-slate-800 rounded-lg" />
            <div className="h-4 w-40 bg-slate-200 dark:bg-slate-800 rounded-md" />
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <div className="lg:col-span-3 h-[380px] bg-slate-200 dark:bg-slate-800 rounded-3xl" />
          <div className="lg:col-span-2 h-[350px] bg-slate-200 dark:bg-slate-800 rounded-3xl" />
        </div>
      </div>
    )
  }

  return (
    <motion.div 
      initial="hidden"
      animate="show"
      variants={containerVariants}
      className="w-full space-y-8 relative"
    >
      
      {/* Header section */}
      <motion.div variants={itemVariants} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] sm:text-[32px] font-bold text-slate-900 dark:text-white font-display tracking-tight leading-tight flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center">
              <SkipForward size={22} className="stroke-[2.5]" />
            </div>
            <span>Skip Delivery</span>
          </h1>
          <p className="text-[13px] font-semibold text-slate-500 dark:text-slate-400 dark:text-slate-500 mt-2 pl-1 flex items-center gap-1.5">
            <Calendar size={14} className="text-slate-450" />
            <span>Pause your delivery for specific dates and earn statement credits instantly</span>
          </p>
        </div>
        
        <Link 
          href="/dashboard" 
          className="inline-flex items-center justify-center px-5 h-10 rounded-xl border border-border dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold text-xs shadow-sm transition-all duration-150 cursor-pointer self-start sm:self-center"
        >
          Back to Dashboard
        </Link>
      </motion.div>

      {/* Columns Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        
        {/* Left Column: Date Selector Form & Skip Day Guide */}
        <motion.div variants={itemVariants} className="lg:col-span-3 space-y-6">
          <form onSubmit={handleSubmit} className="bg-white dark:bg-slate-900 border border-border/50 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-6">
            
            {/* Header controls */}
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-extrabold text-slate-455 dark:text-slate-500 dark:text-slate-400 dark:text-slate-500 uppercase tracking-[2px] pl-0.5 select-none">Select Skip Range</label>
              
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentWeekOffset(prev => Math.max(0, prev - 1))}
                  disabled={currentWeekOffset === 0}
                  className="w-8 h-8 rounded-lg border border-border dark:border-slate-800 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer bg-white dark:bg-slate-900 shadow-3xs"
                  title="Previous Week"
                >
                  <ChevronLeft size={14} className="text-slate-550 dark:text-slate-400 dark:text-slate-500" />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentWeekOffset(prev => Math.min(1, prev + 1))}
                  disabled={currentWeekOffset === 1 || pickerDays.length < 7}
                  className="w-8 h-8 rounded-lg border border-border dark:border-slate-800 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer bg-white dark:bg-slate-900 shadow-3xs"
                  title="Next Week"
                >
                  <ChevronRight size={14} className="text-slate-555 dark:text-slate-400 dark:text-slate-500" />
                </button>
              </div>
            </div>

            {/* Date Grid */}
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-2.5">
              {pickerDays.map((date) => {
                const dateStr = getLocalISODate(date)
                const isAlreadySkipped = skipDatesSet.has(dateStr)
                const isRangeStart = selectedDate === dateStr
                const isRangeEnd = selectedEndDate === dateStr
                const isInRange = selectedDate && selectedEndDate ? dateStr > selectedDate && dateStr < selectedEndDate : false
                const isTomorrow = date.getTime() === tomorrow.getTime()
                const isDisabled = isAlreadySkipped || (isTomorrow && isCutoffPassed)

                return (
                  <button
                    key={dateStr}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      if (!selectedDate || selectedEndDate) {
                        setSelectedDate(dateStr)
                        setSelectedEndDate('')
                      } else if (dateStr < selectedDate) {
                        setSelectedDate(dateStr)
                        setSelectedEndDate('')
                      } else {
                        setSelectedEndDate(dateStr)
                      }
                      setError('')
                      setSuccessMsg('')
                    }}
                    className={cn(
                      'h-20 sm:h-[84px] rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all relative overflow-hidden select-none',
                      isRangeStart || isRangeEnd
                        ? 'border-[#014DA4] dark:border-blue-400 bg-[#014DA4]/5 dark:bg-blue-950/15 ring-1 ring-[#014DA4] dark:ring-blue-400 text-[#014DA4] dark:text-blue-400'
                        : isInRange
                          ? 'border-[#014DA4]/20 dark:border-blue-800/40 bg-[#014DA4]/5 dark:bg-blue-950/10 text-[#014DA4] dark:text-blue-400'
                          : isDisabled
                            ? 'border-border/30 dark:border-slate-800/45 bg-slate-50/75 dark:bg-slate-950/40 text-slate-350 dark:text-slate-600 dark:text-slate-400 dark:text-slate-500 cursor-not-allowed opacity-65'
                            : 'border-border dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 text-slate-550 dark:text-slate-300 cursor-pointer shadow-3xs'
                    )}
                  >
                    <span className="text-[9.5px] font-extrabold uppercase tracking-wider">
                      {date.toLocaleDateString('en-IN', { weekday: 'short' })}
                    </span>
                    <span className={cn(
                      'text-xl font-black leading-none',
                      isRangeStart || isRangeEnd || isInRange ? 'text-[#014DA4] dark:text-blue-400' : (isDisabled ? 'text-slate-300 dark:text-slate-600 dark:text-slate-400 dark:text-slate-500' : 'text-slate-800 dark:text-slate-200')
                    )}>
                      {date.getDate()}
                    </span>
                    {isRangeStart && (
                      <div className="absolute top-0 right-0 w-4 h-4 bg-[#014DA4] rounded-bl-lg flex items-center justify-center">
                        <CheckCircle2 size={8} className="text-white" />
                      </div>
                    )}
                    {isRangeEnd && selectedEndDate !== selectedDate && (
                      <div className="absolute top-0 left-0 w-4 h-4 bg-[#014DA4] rounded-br-lg flex items-center justify-center">
                        <CheckCircle2 size={8} className="text-white" />
                      </div>
                    )}
                    {isAlreadySkipped && (
                      <div className="absolute top-0 right-0 w-4 h-4 bg-[#014DA4] rounded-bl-lg flex items-center justify-center">
                        <SkipForward size={8} className="text-white" />
                      </div>
                    )}
                  </button>
                )
              })}
            </div>

            {/* Confirmation details */}
            {selectedDate && (
              <div className="bg-slate-50 dark:bg-slate-950/45 border border-slate-100 dark:border-slate-800 rounded-2xl p-4.5 flex items-center justify-between select-none gap-4">
                <div>
                  <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 dark:text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">Confirming Skip For</p>
                  <p className="text-[14px] font-black text-slate-800 dark:text-slate-200">
                    {selectedRangeLabel}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 dark:text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">Statement Credit</p>
                  <p className="text-[14.5px] font-black text-emerald-650 dark:text-emerald-500 font-mono">+₹{((subscription?.daily_rate || 0) * selectedDates.length).toFixed(2)}</p>
                </div>
              </div>
            )}

            {/* Notifications */}
            {error && (
              <p className="text-xs text-rose-600 font-bold flex items-center gap-2 pl-1">
                <AlertCircle size={14} className="text-rose-500" /> 
                <span>{error}</span>
              </p>
            )}

            {successMsg && (
              <p className="text-xs text-emerald-650 font-bold flex items-center gap-2 pl-1">
                <CheckCircle2 size={14} className="text-emerald-500" /> 
                <span>{successMsg}</span>
              </p>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading || !selectedDate}
              className="w-full h-12 rounded-xl bg-[#014DA4] hover:bg-[#014DA4]/95 active:scale-[0.98] text-white font-extrabold text-xs shadow-sm transition-all border-none flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <SkipForward size={14} className="stroke-[2.5]" />
                  <span>{selectedDates.length > 1 ? `Confirm ${selectedDates.length} Skips` : 'Confirm Skip Day'}</span>
                </>
              )}
            </button>
          </form>

          {/* Skip Day Guide Card */}
          <div className="bg-white dark:bg-slate-900 border border-border/50 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5 text-[12.5px] font-semibold text-slate-500 dark:text-slate-400">
            <h3 className="text-[11px] font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-[2.5px] pl-0.5 select-none">Skip Delivery Rules</h3>
            
            <div className="space-y-4 text-left leading-relaxed">
              <div className="flex gap-3">
                <div className="w-6 h-6 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200/50 dark:border-slate-800 flex items-center justify-center text-[#014DA4] dark:text-blue-400 flex-shrink-0 mt-0.5 font-mono font-black text-[10px]">1</div>
                <div>
                  <p className="font-bold text-slate-800 dark:text-slate-200 text-sm">Next-Day Delivery Cutoff</p>
                  <p className="text-slate-450 dark:text-slate-400 mt-1">Need to pause tomorrow morning&apos;s milk? Simply select tomorrow&apos;s date and confirm before <strong className="text-rose-500 font-bold">9:00 PM tonight</strong>.</p>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="w-6 h-6 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200/50 dark:border-slate-800 flex items-center justify-center text-[#014DA4] dark:text-blue-400 flex-shrink-0 mt-0.5 font-mono font-black text-[10px]">2</div>
                <div>
                  <p className="font-bold text-slate-800 dark:text-slate-200 text-sm">Flexible Advance Planning</p>
                  <p className="text-slate-450 dark:text-slate-400 mt-1">Planning a trip? You can also schedule skips for any future dates up to <strong className="text-emerald-600 dark:text-emerald-500 font-bold">14 days ahead</strong> in your paid monthly period.</p>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="w-6 h-6 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200/50 dark:border-slate-800 flex items-center justify-center text-[#014DA4] dark:text-blue-400 flex-shrink-0 mt-0.5 font-mono font-black text-[10px]">3</div>
                <div>
                  <p className="font-bold text-slate-800 dark:text-slate-200 text-sm">Automatic Bill Credit</p>
                  <p className="text-slate-455 dark:text-slate-400 mt-1">Each skipped day generates a statement credit equal to your daily rate of <strong className="text-emerald-650 dark:text-emerald-500 font-extrabold">₹{subscription?.daily_rate?.toFixed(2) || '0.00'}</strong>, automatically discounted from your next bill.</p>
                </div>
              </div>
            </div>
            
            {isCutoffPassed && (
              <div className="p-3 bg-rose-50/10 dark:bg-rose-950/20 border border-rose-100/40 dark:border-rose-900/30 rounded-xl flex gap-2.5">
                <AlertCircle className="text-rose-500 flex-shrink-0 mt-0.5" size={16} />
                <div className="text-left">
                  <h4 className="text-[10px] font-black text-rose-700 dark:text-rose-400 uppercase tracking-wide">Tonight&apos;s 9:00 PM Cutoff Passed</h4>
                  <p className="text-[10.5px] text-rose-900 dark:text-rose-300 font-semibold leading-normal mt-0.5">Tomorrow morning&apos;s delivery dispatch is locked. You can pause or skip starting from the day after tomorrow.</p>
                </div>
              </div>
            )}
          </div>
        </motion.div>

        {/* Right Column: Confirmed Skips */}
        <motion.div variants={itemVariants} className="lg:col-span-2 space-y-6">
          
          {/* Confirmed Skips Card */}
          <div className="bg-white dark:bg-slate-900 border border-border/50 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden flex flex-col justify-between">
            <div className="p-5 border-b border-border/50 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-left select-none">
              <h3 className="text-[13px] font-black text-[#014DA4] dark:text-blue-400 uppercase tracking-wider font-display">Confirmed Skips</h3>
              <p className="text-[10px] text-slate-400 dark:text-slate-500 dark:text-slate-400 dark:text-slate-500 font-semibold mt-0.5 uppercase tracking-widest">Upcoming paused slots</p>
            </div>
            
            <div className="p-2">
              {upcomingSkips.length === 0 ? (
                <div className="text-center py-12 px-5">
                  <CalendarDays size={32} className="text-slate-350 dark:text-slate-600 dark:text-slate-400 dark:text-slate-500 mx-auto mb-3 stroke-[1.5]" />
                  <p className="text-[12px] text-slate-400 dark:text-slate-500 dark:text-slate-400 dark:text-slate-500 font-semibold">
                    No upcoming skipped deliveries. Select a date on the calendar to schedule a skip.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[400px] overflow-y-auto pr-1">
                  {upcomingSkips.map((skip, idx) => {
                    const isPreScheduled = Number(skip.credit_amount) === 0
                    const cancellable = isSkipCancellable(skip.skip_date) && !isPreScheduled
                    return (
                      <div key={idx} className="p-4 flex items-center justify-between hover:bg-slate-50/40 dark:hover:bg-slate-800/30 transition-colors gap-3">
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <div className={cn(
                            "w-8.5 h-8.5 rounded-xl flex items-center justify-center flex-shrink-0",
                            isPreScheduled ? "bg-amber-500/10 text-amber-500" : "bg-rose-500/10 text-rose-500"
                          )}>
                            <CalendarDays size={15} />
                          </div>
                          <div className="text-left min-w-0">
                            <p className="text-[13.5px] font-bold text-slate-800 dark:text-slate-200 leading-none truncate">
                              {new Date(skip.skip_date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                            </p>
                            <p className="text-[10.5px] font-medium text-slate-400 dark:text-slate-500 mt-1 truncate">
                              {isPreScheduled ? "Excluded during monthly plan booking" : "Credit applied to next bill"}
                            </p>
                          </div>
                        </div>
                        
                        {cancellable && (
                          <div className="flex-shrink-0">
                            <button
                              type="button"
                              onClick={() => setCancelDate(skip.skip_date)}
                              className="px-3.5 py-1.5 text-[11px] font-black rounded-full bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white transition-all cursor-pointer shadow-3xs"
                              title="Cancel Skip & Restore Delivery"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                        
                        <div className="text-right flex-shrink-0 flex flex-col items-end gap-1">
                          <span className={cn(
                            "inline-flex text-[9px] font-extrabold px-2 py-0.5 rounded-full border",
                            isPreScheduled
                              ? "text-amber-700 bg-amber-500/10 border-amber-200/20"
                              : "text-green-700 bg-green-500/10 border-green-200/15"
                          )}>
                            {isPreScheduled ? "Pre-Scheduled" : "Confirmed"}
                          </span>
                          <p className={cn(
                            "text-[11.5px] font-extrabold font-mono leading-none",
                            isPreScheduled
                              ? "text-slate-500 dark:text-slate-400"
                              : "text-emerald-650 dark:text-emerald-500"
                          )}>
                            {isPreScheduled ? "Plan Discount" : `+₹${Number(skip.credit_amount).toFixed(2)}`}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

        </motion.div>

      </div>

      <Modal
        open={isConfirmOpen}
        onOpenChange={setIsConfirmOpen}
        title="Confirm Skip Delivery"
        size="md"
      >
        <div className="space-y-6 pt-2">
          <div className="flex items-center gap-4 bg-slate-50 dark:bg-slate-950/40 p-4 rounded-2xl border border-slate-100 dark:border-slate-800/80">
            <div className="w-12 h-12 rounded-xl bg-[#014DA4]/10 dark:bg-blue-500/10 text-[#014DA4] dark:text-blue-400 flex items-center justify-center flex-shrink-0">
              <Calendar size={24} className="stroke-[2.5]" />
            </div>
            <div className="text-left">
              <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest leading-none mb-1.5">
                Skip Range
              </p>
              <p className="text-base font-black text-slate-800 dark:text-slate-200">
                {selectedRangeLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between p-4 bg-emerald-500/5 dark:bg-emerald-500/10 border border-emerald-500/10 dark:border-emerald-500/20 rounded-2xl">
            <div className="text-left">
              <p className="text-[11px] font-bold text-emerald-600/85 dark:text-emerald-400/85 uppercase tracking-widest leading-none mb-1.5">
                Statement Credit
              </p>
              <p className="text-xs text-slate-450 dark:text-slate-400 font-semibold leading-none">
                Credited to your next bill
              </p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-black text-emerald-650 dark:text-emerald-500 font-mono">
                +₹{((subscription?.daily_rate || 0) * selectedDates.length).toFixed(2)}
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold text-center leading-relaxed max-w-sm mx-auto">
            {selectedDates.length === 1
              ? 'Please note: Submitting this skip request will pause your milk delivery for this day.'
              : `Please note: Submitting this skip range will pause your milk delivery for ${selectedDates.length} days.`}
          </p>

          <div className="flex gap-3 justify-end pt-4 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => setIsConfirmOpen(false)}
              className="px-5 h-11 rounded-xl border border-border dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold text-xs shadow-sm transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={executeSkip}
              disabled={loading}
              className="px-6 h-11 rounded-xl bg-[#014DA4] hover:bg-[#014DA4]/95 active:scale-[0.98] text-white font-extrabold text-xs shadow-sm transition-all border-none flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <SkipForward size={14} className="stroke-[2.5]" />
                  <span>{selectedDates.length > 1 ? `Confirm ${selectedDates.length} Skips` : 'Confirm Skip'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>
      <Modal
        open={!!cancelDate}
        onOpenChange={(open) => !open && setCancelDate(null)}
        title="Cancel Skip Delivery"
        size="md"
      >
        <div className="space-y-6 pt-2">
          <div className="flex items-center gap-4 bg-slate-50 dark:bg-slate-950/40 p-4 rounded-2xl border border-slate-100 dark:border-slate-800/80">
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center flex-shrink-0">
              <CalendarDays size={24} className="stroke-[2.5]" />
            </div>
            <div className="text-left">
              <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest leading-none mb-1.5">
                Restore Delivery For
              </p>
              <p className="text-base font-black text-slate-800 dark:text-slate-200">
                {cancelDate && new Date(cancelDate).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
          </div>

          <div className="p-4 bg-rose-50/10 dark:bg-rose-950/20 border border-rose-100/30 dark:border-rose-900/35 rounded-2xl">
            <p className="text-xs text-rose-800 dark:text-rose-350 font-semibold leading-relaxed">
              <strong>Warning:</strong> This will cancel your skip request and resume normal milk delivery for this date.
            </p>
          </div>

          <div className="flex gap-3 justify-end pt-4 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => setCancelDate(null)}
              className="px-5 h-11 rounded-xl border border-border dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold text-xs shadow-sm transition-all cursor-pointer"
            >
              Keep Skipped
            </button>
            <button
              type="button"
              onClick={executeCancelSkip}
              disabled={loading}
              className="px-6 h-11 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white font-extrabold text-xs shadow-sm transition-all border-none flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <CheckCircle2 size={14} className="stroke-[2.5]" />
                  <span>Restore Delivery</span>
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>
    </motion.div>
  )
}



