'use client'

import { createContext, useContext, useState, useEffect, ReactNode } from 'react'

export interface CartItem {
  id: string
  name: string
  price: string
  unitPrice: number
  unit: string
  image: string | null
  quantity: number
  stock?: number
}

interface CartContextType {
  cartItems: CartItem[]
  addToCart: (item: Omit<CartItem, 'quantity'> & { quantity?: number }) => void
  removeFromCart: (idOrName: string) => void
  updateQuantity: (idOrName: string, quantity: number) => void
  clearCart: () => void
  isCartOpen: boolean
  openCart: () => void
  closeCart: () => void
  cartTotal: number
  cartCount: number
}

const CartContext = createContext<CartContextType | undefined>(undefined)

export function CartProvider({ children }: { children: ReactNode }) {
  const [cartItems, setCartItems] = useState<CartItem[]>([])
  const [isCartOpen, setIsCartOpen] = useState(false)
  const [isMounted, setIsMounted] = useState(false)

  // Load cart from local storage on mount
  useEffect(() => {
    setIsMounted(true)
    const storedCart = localStorage.getItem('amruth_cart')
    if (storedCart) {
      try {
        const parsed = JSON.parse(storedCart)
        if (Array.isArray(parsed)) {
          // Only keep valid items that have a product id
          const valid = parsed
            .filter((i: any) => i && typeof i.id === 'string' && i.id.length > 0 && Number(i.quantity) > 0)
            .map((i: any) => ({
              ...i,
              unitPrice: typeof i.unitPrice === 'number'
                ? i.unitPrice
                : parseFloat(String(i.price || '0').replace(/[^\d.]/g, '')) || 0,
              quantity: Math.max(1, Number(i.quantity) || 1)
            }))
          setCartItems(valid)
        }
      } catch (e) {
        console.error('Failed to parse cart items')
      }
    }
  }, [])

  // Save cart to local storage whenever it changes
  useEffect(() => {
    if (isMounted) {
      localStorage.setItem('amruth_cart', JSON.stringify(cartItems))
    }
  }, [cartItems, isMounted])

  const addToCart = (item: Omit<CartItem, 'quantity'> & { quantity?: number }) => {
    const addQty = Math.max(1, item.quantity ?? 1)
    setCartItems(prev => {
      const existing = prev.find(i => i.id === item.id)
      const maxStock = item.stock ?? existing?.stock
      if (existing) {
        const nextQty = maxStock && maxStock > 0
          ? Math.min(maxStock, existing.quantity + addQty)
          : existing.quantity + addQty
        return prev.map(i => i.id === item.id ? { ...i, ...item, quantity: nextQty } : i)
      }
      const initialQty = maxStock && maxStock > 0 ? Math.min(maxStock, addQty) : addQty
      return [...prev, { ...item, quantity: initialQty }]
    })
  }

  const removeFromCart = (idOrName: string) => {
    setCartItems(prev => prev.filter(i => i.id !== idOrName && i.name !== idOrName))
  }

  const updateQuantity = (idOrName: string, quantity: number) => {
    if (quantity < 1) {
      removeFromCart(idOrName)
      return
    }
    setCartItems(prev => prev.map(i => {
      if (i.id !== idOrName && i.name !== idOrName) return i
      const clamped = i.stock && i.stock > 0 ? Math.min(i.stock, quantity) : quantity
      return { ...i, quantity: clamped }
    }))
  }

  const clearCart = () => setCartItems([])

  const cartTotal = cartItems.reduce((total, item) => {
    const numericPrice = typeof item.unitPrice === 'number' && !isNaN(item.unitPrice)
      ? item.unitPrice
      : parseFloat(String(item.price || '0').replace(/[^\d.]/g, '')) || 0
    return total + (numericPrice * item.quantity)
  }, 0)

  const cartCount = cartItems.reduce((acc, item) => acc + item.quantity, 0)

  return (
    <CartContext.Provider value={{
      cartItems,
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      isCartOpen,
      openCart: () => setIsCartOpen(true),
      closeCart: () => setIsCartOpen(false),
      cartTotal,
      cartCount
    }}>
      {children}
    </CartContext.Provider>
  )
}

export function useCart() {
  const context = useContext(CartContext)
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider')
  }
  return context
}
