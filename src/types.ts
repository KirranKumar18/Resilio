export type Category = 'All' | 'Desk' | 'Drinkware' | 'Carry';

export type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'name-asc';

export interface ProductVariant {
  id: string;
  name: string;
  hex: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: Exclude<Category, 'All'>;
  price: number;
  shortSpec: string;
  description: string;
  materials: string;
  dimensions: string;
  weight: string;
  featuredOrder: number;
  image: string;
  variants: ProductVariant[];
}

export interface CartItem {
  productId: string;
  variantId: string;
  quantity: number;
}

export type ShippingMethod = 'standard' | 'express';

export interface OrderReceipt {
  orderId: string;
  dateIso: string;
  email: string;
  fullName: string;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  shippingMethod: ShippingMethod;
  items: Array<{
    productName: string;
    variantName: string;
    quantity: number;
    unitPrice: number;
  }>;
  subtotal: number;
  shippingCost: number;
  total: number;
}
