'use client'

import { useState, useEffect, Suspense, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { Navbar } from '@/components/layout/Navbar'
import { Footer } from '@/components/layout/Footer'
import { useCart } from '@/contexts/CartContext'
import {
  ShoppingBag, Plus, Minus, Trash2, CheckCircle2, ArrowRight,
  Truck, ShieldCheck, MapPin, Phone, User, Clock, AlertCircle, Loader2, Image as ImageIcon
} from 'lucide-react'
import { useDeliveryAreas } from '@/hooks/useDeliveryAreas'

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Razorpay: any;
  }
}

interface Product {
  id: string
  name: string
  price: number
  unit: string
  category: string
  image_url: string | null
  stock: number
  stock_available?: number
  is_active: boolean
  is_subscription?: boolean
  tagline?: string
}

interface CheckoutLineItem {
  product: Product
  quantity: number
}

function getEffectiveStock(p: Product): number {
  if (typeof p.stock === 'number') return Math.max(0, p.stock)
  if (typeof p.stock_available === 'number') return Math.max(0, p.stock_available)
  return 0
}

function CheckoutContent() {
  const searchParams = useSearchParams()
  const productId = searchParams.get('product_id')
  const mode = searchParams.get('mode')
  const { cartItems, clearCart } = useCart()

  const [allProducts, setAllProducts] = useState<Product[]>([])
  const [orderItems, setOrderItems] = useState<CheckoutLineItem[]>([])
  const [loading, setLoading] = useState(true)
  const initializedRef = useRef(false)

  // Customer Details Form
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const { areas: DELIVERY_AREAS, loading: areasLoading } = useDeliveryAreas()
  const [area, setArea] = useState<string>('')

  // Set default area when areas load
  useEffect(() => {
    if (DELIVERY_AREAS.length > 0 && !area) {
      setArea(DELIVERY_AREAS[0])
    }
  }, [DELIVERY_AREAS, area])
  const [address, setAddress] = useState('')
  const [landmark, setLandmark] = useState('')
  const [deliveryNotes, setDeliveryNotes] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [orderSuccess, setOrderSuccess] = useState(false)
  const [orderResult, setOrderResult] = useState<{
    order_id: string
    total_amount: number
    delivery_date: string
    items: { name: string; quantity: number; unit: string; subtotal: number }[]
  } | null>(null)

  // Pre-fill profile if logged in
  useEffect(() => {
    fetch('/api/customer/dashboard')
      .then(r => r.json())
      .then(data => {
        if (data.success && data.profile) {
          if (data.profile.full_name) setFullName(data.profile.full_name)
          if (data.profile.phone) setPhone(data.profile.phone)
          if (data.profile.address) setAddress(data.profile.address)
          if (data.profile.area) {
            setArea(data.profile.area)
          }
        }
      })
      .catch(() => {})
  }, [])

  // Fetch all active standalone products
  useEffect(() => {
    async function loadProducts() {
      setLoading(true)
      try {
        const res = await fetch('/api/products', { cache: 'no-store' })
        const data = await res.json()
        if (data.success && Array.isArray(data.products)) {
          const standalone = data.products.filter((p: Product) => p.is_active && !p.is_subscription)
          setAllProducts(standalone)
        }
      } catch (err) {
        console.error('Failed to fetch products for checkout', err)
      } finally {
        setLoading(false)
      }
    }
    loadProducts()
  }, [])

  // Initialize checkout line items once products are loaded
  useEffect(() => {
    if (loading || allProducts.length === 0 || initializedRef.current) return

    const useCartMode = mode === 'cart' || (!productId && cartItems.length > 0)

    if (useCartMode && cartItems.length > 0) {
      const hydrated: CheckoutLineItem[] = []
      for (const ci of cartItems) {
        const matched = allProducts.find(p => p.id === ci.id || p.name === ci.name)
        if (matched) {
          const maxStock = getEffectiveStock(matched)
          if (maxStock > 0) {
            hydrated.push({
              product: matched,
              quantity: Math.max(1, Math.min(maxStock, ci.quantity))
            })
          }
        }
      }
      if (hydrated.length > 0) {
        setOrderItems(hydrated)
        initializedRef.current = true
        return
      }
    }

    if (productId) {
      const found = allProducts.find(p => p.id === productId)
      if (found) {
        const maxStock = getEffectiveStock(found)
        const existingInCart = cartItems.find(ci => ci.id === found.id)
        const initialQty = existingInCart
          ? Math.max(1, Math.min(maxStock || 1, existingInCart.quantity))
          : 1
        setOrderItems([{ product: found, quantity: initialQty }])
        initializedRef.current = true
        return
      }
    }

    const firstInStock = allProducts.find(p => getEffectiveStock(p) > 0) || allProducts[0]
    if (firstInStock) {
      setOrderItems([{ product: firstInStock, quantity: 1 }])
      initializedRef.current = true
    }
  }, [loading, allProducts, productId, mode, cartItems])

  // Load official Razorpay checkout script
  useEffect(() => {
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    document.body.appendChild(script)
    return () => {
      if (document.body.contains(script)) {
        document.body.removeChild(script)
      }
    }
  }, [])

  const updateItemQuantity = (prodId: string, nextQty: number) => {
    if (nextQty < 1) {
      setOrderItems(prev => (prev.length > 1 ? prev.filter(i => i.product.id !== prodId) : prev))
      return
    }
    setOrderItems(prev =>
      prev.map(item => {
        if (item.product.id !== prodId) return item
        const maxStock = getEffectiveStock(item.product)
        const clamped = maxStock > 0 ? Math.min(maxStock, nextQty) : 1
        return { ...item, quantity: clamped }
      })
    )
  }

  const removeItem = (prodId: string) => {
    setOrderItems(prev => prev.filter(i => i.product.id !== prodId))
  }

  const addProductToOrder = (prod: Product) => {
    const maxStock = getEffectiveStock(prod)
    if (maxStock <= 0) return
    setOrderItems(prev => {
      const existing = prev.find(i => i.product.id === prod.id)
      if (existing) {
        return prev.map(i =>
          i.product.id === prod.id
            ? { ...i, quantity: Math.min(maxStock, i.quantity + 1) }
            : i
        )
      }
      return [...prev, { product: prod, quantity: 1 }]
    })
  }

  const subtotal = Math.round(
    orderItems.reduce((sum, item) => sum + Number(item.product.price) * item.quantity, 0) * 100
  ) / 100
  const deliveryFee = 0 // Free delivery promise
  const totalAmount = subtotal + deliveryFee
  const totalUnits = orderItems.reduce((sum, item) => sum + item.quantity, 0)

  const otherAvailableProducts = allProducts.filter(
    p => getEffectiveStock(p) > 0 && !orderItems.some(oi => oi.product.id === p.id)
  )
  const outOfStockItem = orderItems.find(oi => getEffectiveStock(oi.product) < oi.quantity)

  async function handlePayment(e: React.FormEvent) {
    e.preventDefault()
    if (orderItems.length === 0) {
      setError('Please add at least one product to your order.')
      return
    }
    if (outOfStockItem) {
      const avail = getEffectiveStock(outOfStockItem.product)
      setError(
        avail <= 0
          ? `${outOfStockItem.product.name} is currently out of stock. Please remove it to continue.`
          : `Only ${avail} unit(s) of ${outOfStockItem.product.name} available.`
      )
      return
    }

    if (!fullName.trim()) { setError('Please enter your full name'); return }
    if (!phone.trim() || phone.replace(/\D/g, '').length < 10) {
      setError('Please enter a valid 10-digit mobile number'); return
    }
    if (!address.trim()) { setError('Please enter your delivery street address'); return }
    if (!area) { setError('Please select your delivery area in Mangaluru'); return }

    setError('')
    setSubmitting(true)

    const itemsPayload = orderItems.map(item => ({
      product_id: item.product.id,
      quantity: item.quantity
    }))

    const itemsSnapshot = orderItems.map(item => ({
      name: item.product.name,
      quantity: item.quantity,
      unit: item.product.unit,
      subtotal: Math.round(Number(item.product.price) * item.quantity * 100) / 100
    }))

    const descriptionText = `Order: ${orderItems.map(i => `${i.quantity}x ${i.product.name}`).join(', ')}`.slice(0, 220)

    try {
      // Step 1: Create Real Razorpay Order
      const rzpRes = await fetch('/api/products/create-razorpay-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: itemsPayload,
          customer_info: {
            full_name: fullName.trim(),
            phone: phone.trim(),
            delivery_address: address.trim(),
            area: area.trim(),
            landmark: landmark.trim(),
            delivery_notes: deliveryNotes.trim()
          }
        })
      })

      const rzpData = await rzpRes.json()
      if (!rzpData.success) {
        setError(rzpData.message || 'Failed to initialize Razorpay payment gateway')
        setSubmitting(false)
        return
      }

      // Step 2: Open Real Razorpay UI Modal
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const options: any = {
        key: rzpData.key_id,
        amount: rzpData.amount,
        currency: rzpData.currency,
        name: 'Amruth Dairy',
        description: descriptionText,
        order_id: rzpData.order_id,
        prefill: {
          name: fullName,
          contact: phone,
        },
        theme: {
          color: '#02429C'
        },
        handler: async function (response: {
          razorpay_order_id: string
          razorpay_payment_id: string
          razorpay_signature: string
        }) {
          // Step 3: Complete Order Creation on Payment Success
          try {
            const orderRes = await fetch('/api/products/order', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                items: itemsPayload,
                customer_info: {
                  full_name: fullName,
                  phone,
                  delivery_address: address,
                  area,
                  landmark,
                  delivery_notes: deliveryNotes
                },
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature
              })
            })

            const orderData = await orderRes.json()
            if (orderData.success) {
              clearCart()
              setOrderResult({
                order_id: orderData.order_id,
                total_amount: orderData.total_amount,
                delivery_date: orderData.delivery_date,
                items: itemsSnapshot
              })
              setOrderSuccess(true)
            } else {
              setError(orderData.message || 'Payment received, but failed to record order. Please contact support.')
            }
          } catch (err) {
            console.error('Order verification error', err)
            setError('Payment succeeded but verification failed. Please contact support.')
          } finally {
            setSubmitting(false)
          }
        },
        modal: {
          ondismiss: function () {
            setSubmitting(false)
          }
        }
      }

      if (window.Razorpay) {
        const rzp = new window.Razorpay(options)
        rzp.open()
      } else {
        setError('Razorpay SDK failed to load. Please refresh and try again.')
        setSubmitting(false)
      }

    } catch (err) {
      console.error('Checkout error:', err)
      setError('Network error. Please try again.')
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 text-[#02429C] animate-spin" />
          <p className="text-sm font-semibold text-slate-600">Loading checkout...</p>
        </div>
      </div>
    )
  }

  // SUCCESS CONFIRMATION VIEW
  if (orderSuccess && orderResult) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
        <Navbar />
        <main className="pt-28 md:pt-32 pb-16 px-4 max-w-xl mx-auto w-full flex-1 flex flex-col justify-center">
          <div className="bg-white rounded-3xl p-8 sm:p-10 shadow-2xl border border-slate-100 text-center space-y-6">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 size={36} />
            </div>

            <div>
              <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold uppercase tracking-wider">
                Payment Successful
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2">
                Order Confirmed!
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Thank you, <strong className="text-slate-800">{fullName}</strong>! Your order has been placed.
              </p>
            </div>

            {/* Receipt Box */}
            <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200/80 text-left space-y-3 text-sm">
              <div className="flex justify-between border-b border-slate-200/60 pb-2">
                <span className="text-slate-500 font-medium">Order Reference</span>
                <span className="font-mono font-bold text-slate-800">{orderResult.order_id.slice(0, 12)}...</span>
              </div>
              <div className="border-b border-slate-200/60 pb-2 space-y-1.5">
                <span className="text-slate-500 font-medium block">Items Ordered</span>
                {orderResult.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between items-center text-xs sm:text-sm">
                    <span className="font-bold text-slate-800">
                      {it.quantity}x {it.name} <span className="text-slate-400 font-medium">({it.unit})</span>
                    </span>
                    <span className="font-bold text-slate-700">₹{it.subtotal}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between border-b border-slate-200/60 pb-2">
                <span className="text-slate-500 font-medium">Total Paid</span>
                <span className="font-extrabold text-emerald-600">₹{orderResult.total_amount}</span>
              </div>
              <div className="flex justify-between border-b border-slate-200/60 pb-2">
                <span className="text-slate-500 font-medium">Delivery Area</span>
                <span className="font-bold text-slate-800">{area}</span>
              </div>
              <div className="flex justify-between pt-1">
                <span className="text-slate-500 font-medium">Delivery Estimate</span>
                <span className="font-extrabold text-[#02429C]">Tomorrow (5:00 - 7:00 AM)</span>
              </div>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <Link href="/#" className="flex-1 py-3.5 px-5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm transition-colors text-center">
                Back to Home
              </Link>
              <Link href="/subscribe" className="flex-1 py-3.5 px-5 rounded-xl bg-[#02429C] hover:bg-[#013378] text-white font-bold text-sm transition-colors text-center shadow-md">
                Explore Milk Subscription →
              </Link>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <Navbar />

      <main className="pt-28 md:pt-32 pb-16 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto w-full flex-1">
        
        {/* Header */}
        <div className="mb-8 text-center sm:text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 text-[#02429C] text-xs font-bold uppercase tracking-wider mb-2">
            <ShoppingBag size={14} /> Express Direct Checkout
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-950 font-cabinet">
            Complete Your Order
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Order multiple bottles or combine products in one single order • Free sunrise delivery across Mangaluru
          </p>
        </div>

        {error && (
          <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold flex items-center gap-2">
            <AlertCircle size={18} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handlePayment} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* ORDER SUMMARY CARD — Shown FIRST on mobile so quantity (+/-) & add-more controls are immediately visible */}
          <div className="order-1 lg:order-2 lg:col-span-5 space-y-6">
            <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-lg border border-slate-200/80 lg:sticky lg:top-28 space-y-5">
              
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h3 className="font-extrabold text-slate-900 text-lg font-cabinet">Your Order</h3>
                  <p className="text-[11px] text-slate-500 font-medium">
                    Tap <span className="font-bold text-[#02429C]">+</span> to order 2+ bottles or add more items
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center gap-1 shrink-0">
                  <Truck size={12} /> Free Delivery
                </span>
              </div>

              {/* Selected Line Items with prominent Quantity Controls */}
              {orderItems.length === 0 ? (
                <div className="p-6 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
                  <p className="text-sm font-bold text-slate-700">Your order is empty</p>
                  <p className="text-xs text-slate-500">Pick any product below to add it to your order.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {orderItems.map(({ product, quantity }) => {
                    const maxStock = getEffectiveStock(product)
                    const lineTotal = Math.round(Number(product.price) * quantity * 100) / 100
                    const isOutOfStock = maxStock <= 0

                    return (
                      <div
                        key={product.id}
                        className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-3"
                      >
                        <div className="flex items-center gap-3.5">
                          <div className="w-14 h-14 relative rounded-xl overflow-hidden bg-white shrink-0 border border-slate-200">
                            {product.image_url ? (
                              <Image
                                src={product.image_url}
                                alt={product.name}
                                fill
                                className="object-contain p-1"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
                                <ImageIcon size={20} strokeWidth={1.5} />
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <h4 className="font-bold text-slate-900 text-sm truncate">{product.name}</h4>
                              {orderItems.length > 1 && (
                                <button
                                  type="button"
                                  aria-label={`Remove ${product.name}`}
                                  onClick={() => removeItem(product.id)}
                                  className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer transition-colors"
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 font-medium">₹{product.price} / {product.unit}</p>
                            <p className={`text-[11px] font-semibold mt-0.5 ${isOutOfStock ? 'text-rose-600' : 'text-emerald-600'}`}>
                              {isOutOfStock ? 'Out of Stock' : `In Stock (${maxStock} available)`}
                            </p>
                          </div>
                        </div>

                        {/* Inline Quantity Selector */}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-200/70">
                          <div className="flex items-center gap-2 bg-white border border-slate-200 p-1 rounded-xl shadow-2xs">
                            <button
                              type="button"
                              aria-label={`Decrease ${product.name} quantity`}
                              onClick={() => updateItemQuantity(product.id, quantity - 1)}
                              disabled={quantity <= 1 && orderItems.length === 1}
                              className="w-8 h-8 rounded-lg bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors font-bold cursor-pointer disabled:opacity-40"
                            >
                              <Minus size={14} />
                            </button>
                            <span className="font-extrabold text-slate-900 text-sm min-w-[2.25rem] text-center">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase ${product.name} quantity`}
                              disabled={isOutOfStock || quantity >= maxStock}
                              onClick={() => updateItemQuantity(product.id, quantity + 1)}
                              className="w-8 h-8 rounded-lg bg-[#02429C] hover:bg-[#013378] flex items-center justify-center text-white transition-colors font-bold cursor-pointer disabled:opacity-40"
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                          <div className="text-right">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block leading-none">
                              {quantity} × ₹{product.price}
                            </span>
                            <span className="font-extrabold text-slate-900 text-base">₹{lineTotal}</span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Quick Add More Products Shelf */}
              {otherAvailableProducts.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-2.5">
                  <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
                    Add More Items to This Order
                  </p>
                  <div className="space-y-2">
                    {otherAvailableProducts.map(otherProd => (
                      <div
                        key={otherProd.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-blue-50/40 border border-blue-100/80"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 truncate">{otherProd.name}</p>
                          <p className="text-[11px] text-slate-500 font-medium">
                            ₹{otherProd.price} / {otherProd.unit}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addProductToOrder(otherProd)}
                          className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#02429C] text-[#02429C] hover:text-white border border-[#02429C]/25 text-xs font-extrabold transition-colors flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                        >
                          <Plus size={12} />
                          <span>Add</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Price Breakdown */}
              <div className="space-y-2.5 pt-4 border-t border-slate-100 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Items Subtotal ({totalUnits} {totalUnits === 1 ? 'unit' : 'units'})</span>
                  <span className="font-bold text-slate-900">₹{subtotal}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Charge ({area || 'Mangaluru'})</span>
                  <span className="font-bold text-emerald-600">FREE</span>
                </div>
                <div className="flex justify-between text-slate-900 font-extrabold text-base pt-3 border-t border-slate-200">
                  <span>Total Payable</span>
                  <span className="text-[#02429C] text-xl">₹{totalAmount}</span>
                </div>
              </div>

              {/* Desktop Checkout Button */}
              <button
                type="submit"
                disabled={submitting || orderItems.length === 0 || Boolean(outOfStockItem)}
                className="hidden lg:flex w-full py-4 px-6 rounded-2xl bg-[#02429C] hover:bg-[#013378] text-white font-extrabold text-base transition-all duration-200 shadow-xl shadow-blue-900/20 items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 size={20} className="animate-spin" />
                    <span>Opening Payment Gateway...</span>
                  </>
                ) : (
                  <>
                    <span>Pay ₹{totalAmount} with Razorpay</span>
                    <ArrowRight size={18} />
                  </>
                )}
              </button>

              <div className="hidden lg:flex pt-1 items-center justify-center gap-4 text-slate-400 text-xs font-semibold">
                <span className="flex items-center gap-1"><ShieldCheck size={14} className="text-emerald-600" /> 100% Safe Payment</span>
                <span>•</span>
                <span className="flex items-center gap-1"><Clock size={14} className="text-[#02429C]" /> 5 AM Sunrise Promise</span>
              </div>

            </div>
          </div>

          {/* LEFT (Below Order Summary on mobile): Customer Address & Details Form */}
          <div className="order-2 lg:order-1 lg:col-span-7 space-y-6">
            
            {/* Step 1: Contact Details */}
            <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-sm border border-slate-200/80 space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-8 h-8 rounded-full bg-[#02429C]/10 text-[#02429C] flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Customer Contact</h2>
                  <p className="text-xs text-slate-500">No login required for express product delivery</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Full Name *
                  </label>
                  <div className="relative">
                    <User size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      required
                      placeholder="e.g. Rahul Shetty"
                      value={fullName}
                      onChange={e => setFullName(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#02429C] focus:border-transparent text-sm text-slate-900 font-medium"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Mobile Number *
                  </label>
                  <div className="relative">
                    <Phone size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="tel"
                      required
                      placeholder="10-digit phone number"
                      maxLength={10}
                      value={phone}
                      onChange={e => setPhone(e.target.value.replace(/\D/g, ''))}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#02429C] focus:border-transparent text-sm text-slate-900 font-medium"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Step 2: Delivery Location & Area Selection */}
            <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-sm border border-slate-200/80 space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                <div className="w-8 h-8 rounded-full bg-[#02429C]/10 text-[#02429C] flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Mangaluru Delivery Address</h2>
                  <p className="text-xs text-slate-500">We deliver every morning 5:00 AM – 7:00 AM</p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Select Delivery Area in Mangaluru *
                </label>
                <div className="relative">
                  <MapPin size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#02429C]" />
                  <select
                    value={area}
                    onChange={e => setArea(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#02429C] focus:border-transparent text-sm text-slate-900 font-bold bg-white"
                  >
                    {areasLoading ? (
                      <option value="" disabled>Loading areas...</option>
                    ) : (
                      DELIVERY_AREAS.map(a => (
                        <option key={a} value={a}>{a}</option>
                      ))
                    )}
                  </select>
                </div>
                <p className="text-[11px] text-emerald-600 font-medium mt-1 flex items-center gap-1">
                  <CheckCircle2 size={12} /> Doorstep delivery available in {area}
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Street Address / House No / Building *
                </label>
                <textarea
                  required
                  rows={2}
                  placeholder="e.g. Flat 302, Green Valley Apartments, Main Road"
                  value={address}
                  onChange={e => setAddress(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#02429C] focus:border-transparent text-sm text-slate-900 font-medium"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Nearby Landmark (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Opposite SBI Bank"
                    value={landmark}
                    onChange={e => setLandmark(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#02429C] focus:border-transparent text-sm text-slate-900 font-medium"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Delivery Instructions (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Leave bag at door gate"
                    value={deliveryNotes}
                    onChange={e => setDeliveryNotes(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#02429C] focus:border-transparent text-sm text-slate-900 font-medium"
                  />
                </div>
              </div>
            </div>

            {/* Mobile Checkout Button */}
            <div className="lg:hidden space-y-3">
              <button
                type="submit"
                disabled={submitting || orderItems.length === 0 || Boolean(outOfStockItem)}
                className="w-full py-4 px-6 rounded-2xl bg-[#02429C] hover:bg-[#013378] text-white font-extrabold text-base transition-all duration-200 shadow-xl shadow-blue-900/20 flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 size={20} className="animate-spin" />
                    <span>Opening Payment Gateway...</span>
                  </>
                ) : (
                  <>
                    <span>Pay ₹{totalAmount} ({totalUnits} {totalUnits === 1 ? 'item' : 'items'}) with Razorpay</span>
                    <ArrowRight size={18} />
                  </>
                )}
              </button>

              <div className="flex items-center justify-center gap-4 text-slate-400 text-xs font-semibold">
                <span className="flex items-center gap-1"><ShieldCheck size={14} className="text-emerald-600" /> 100% Safe Payment</span>
                <span>•</span>
                <span className="flex items-center gap-1"><Clock size={14} className="text-[#02429C]" /> 5 AM Sunrise Promise</span>
              </div>
            </div>

          </div>

        </form>
      </main>

      <Footer />
    </div>
  )
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Loader2 className="w-8 h-8 text-[#02429C] animate-spin" />
      </div>
    }>
      <CheckoutContent />
    </Suspense>
  )
}
