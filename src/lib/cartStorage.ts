import type { PublicProduct } from '../types/erp';

export const MULTI_SHOP_CART_STORAGE_KEY = 'ferticare_multi_shop_cart_v1';

export interface MultiShopCartItem {
  productId: string;
  tenantId: string;
  tenantName: string;
  sku: string;
  name: string;
  imageUrl: string;
  unitPrice: number;
  currency: string;
  qty: number;
  /** Live available stock cap when known (undefined for legacy docs without numeric stock). */
  availableStock?: number;
  requiresPrescription: boolean;
  unit: string;
}

export interface ShopCartGroup {
  tenantId: string;
  tenantName: string;
  currency: string;
  items: MultiShopCartItem[];
  subtotal: number;
  itemCount: number;
  requiresPrescription: boolean;
}

export function isProductOrderable(product: Pick<PublicProduct, 'isAvailable' | 'availableStock'>): boolean {
  if (!product.isAvailable) return false;
  if (typeof product.availableStock === 'number' && product.availableStock <= 0) return false;
  return true;
}

export function getMaxOrderableQty(product: Pick<PublicProduct, 'isAvailable' | 'availableStock'>): number {
  if (!isProductOrderable(product)) return 0;
  if (typeof product.availableStock === 'number') {
    return Math.max(0, Math.floor(product.availableStock));
  }
  return 999;
}

export function loadMultiShopCart(): MultiShopCartItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MULTI_SHOP_CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is MultiShopCartItem =>
          item &&
          typeof item.productId === 'string' &&
          typeof item.tenantId === 'string' &&
          typeof item.name === 'string' &&
          typeof item.unitPrice === 'number' &&
          typeof item.qty === 'number' &&
          item.qty > 0
      )
      .map((item) => ({
        ...item,
        qty: Math.max(1, Math.floor(item.qty)),
      }));
  } catch {
    return [];
  }
}

export function saveMultiShopCart(items: MultiShopCartItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MULTI_SHOP_CART_STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('ferticare-cart-updated'));
  } catch {
    // ignore quota errors
  }
}

export function clearMultiShopCart(): void {
  saveMultiShopCart([]);
}

export function addProductToCartState(
  current: MultiShopCartItem[],
  product: PublicProduct,
  requestedQty = 1
): { items: MultiShopCartItem[]; error?: string } {
  const maxQty = getMaxOrderableQty(product);
  if (maxQty <= 0) {
    return {
      items: current,
      error: `"${product.name}" is currently unavailable for ordering.`,
    };
  }
  const addQty = Math.max(1, Math.floor(requestedQty));
  const key = `${product.tenantId}::${product.productId}`;
  const existing = current.find((i) => `${i.tenantId}::${i.productId}` === key);
  const nextQty = (existing?.qty || 0) + addQty;

  if (typeof product.availableStock === 'number' && nextQty > maxQty) {
    return {
      items: current,
      error: `Only ${maxQty} ${product.unit || 'unit(s)'} of "${product.name}" are currently available from ${product.tenantName}.`,
    };
  }

  if (existing) {
    return {
      items: current.map((i) =>
        `${i.tenantId}::${i.productId}` === key
          ? {
              ...i,
              qty: nextQty,
              unitPrice: product.sellingPrice,
              availableStock: product.availableStock,
            }
          : i
      ),
    };
  }

  return {
    items: [
      ...current,
      {
        productId: product.productId || product.id,
        tenantId: product.tenantId,
        tenantName: product.tenantName,
        sku: product.sku || '',
        name: product.name,
        imageUrl: product.imageUrl || '',
        unitPrice: product.sellingPrice,
        currency: product.currency || 'TZS',
        qty: addQty,
        availableStock: product.availableStock,
        requiresPrescription: Boolean(product.requiresPrescription),
        unit: product.unit || 'pcs',
      },
    ],
  };
}

export function updateCartItemQtyState(
  current: MultiShopCartItem[],
  tenantId: string,
  productId: string,
  nextQty: number
): { items: MultiShopCartItem[]; error?: string } {
  if (nextQty <= 0) {
    return {
      items: current.filter((i) => !(i.tenantId === tenantId && i.productId === productId)),
    };
  }
  const target = current.find((i) => i.tenantId === tenantId && i.productId === productId);
  if (!target) return { items: current };
  const cleanQty = Math.floor(nextQty);
  if (typeof target.availableStock === 'number' && cleanQty > target.availableStock) {
    return {
      items: current,
      error: `Only ${target.availableStock} ${target.unit || 'unit(s)'} of "${target.name}" are available.`,
    };
  }
  return {
    items: current.map((i) =>
      i.tenantId === tenantId && i.productId === productId ? { ...i, qty: cleanQty } : i
    ),
  };
}

export function groupCartByShop(items: MultiShopCartItem[]): ShopCartGroup[] {
  const map = new Map<string, ShopCartGroup>();
  for (const item of items) {
    const existing = map.get(item.tenantId);
    if (existing) {
      existing.items.push(item);
      existing.subtotal += item.unitPrice * item.qty;
      existing.itemCount += item.qty;
      existing.requiresPrescription = existing.requiresPrescription || item.requiresPrescription;
    } else {
      map.set(item.tenantId, {
        tenantId: item.tenantId,
        tenantName: item.tenantName,
        currency: item.currency || 'TZS',
        items: [item],
        subtotal: item.unitPrice * item.qty,
        itemCount: item.qty,
        requiresPrescription: item.requiresPrescription,
      });
    }
  }
  return Array.from(map.values());
}
