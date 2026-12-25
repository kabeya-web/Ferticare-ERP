import { createProduct, saveProductCost } from './firestoreService';
import type { Product, ProductCost, Tenant } from '../types/erp';

export interface TabasamuCatalogItem {
  id: string;
  sku: string;
  name: string;
  category: 'Fertility Medicine' | 'Supplements' | 'Test Kits';
  description: string;
  sellingPrice: number;
  buyingPrice: number;
  requiresPrescription?: boolean;
}

export const TABASAMU_CATALOG_SYNC_VERSION = 'v1_42_items';

export const TABASAMU_PRODUCT_CATALOG: TabasamuCatalogItem[] = [
  {
    id: 'tab_prod_01',
    sku: 'TFC-001',
    name: 'Nature Made Prenatal Folic Acid + DHE',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 150000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_02',
    sku: 'TFC-002',
    name: 'OMEGA 3 FISH OIL',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_03',
    sku: 'TFC-003',
    name: 'Nature Made CoQ10',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_04',
    sku: 'TFC-004',
    name: 'Nature Made Magnesium',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_05',
    sku: 'TFC-005',
    name: 'Nature Made Fish Oil',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_06',
    sku: 'TFC-006',
    name: 'Ultra Omega-3',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_07',
    sku: 'TFC-007',
    name: 'Vitamin D3 10,000 IU',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_08',
    sku: 'TFC-008',
    name: 'Magnesium Glycinate',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_09',
    sku: 'TFC-009',
    name: 'Berberine Glucose Support',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_10',
    sku: 'TFC-010',
    name: 'Nature Made Super B-Complex',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_11',
    sku: 'TFC-011',
    name: 'Nature Mad B12',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_12',
    sku: 'TFC-012',
    name: 'PURE PEAK CANDIDA CLEANSE',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_13',
    sku: 'TFC-013',
    name: 'ASHWAGANDHA Maximum strength',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_14',
    sku: 'TFC-014',
    name: 'Omega 3 Fish Oil',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_15',
    sku: 'TFC-015',
    name: 'Kids Multivitamin',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_16',
    sku: 'TFC-016',
    name: 'Multivitamin Tablets',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_17',
    sku: 'TFC-017',
    name: 'C-Supreme',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_18',
    sku: 'TFC-018',
    name: 'SHILAJIT',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_19',
    sku: 'TFC-019',
    name: 'Beat Root Capsules',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_20',
    sku: 'TFC-020',
    name: 'Nature Made Magnesium',
    category: 'Supplements',
    description: '',
    sellingPrice: 120000,
    buyingPrice: 40000,
  },
  {
    id: 'tab_prod_21',
    sku: 'TFC-021',
    name: 'Complete',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 160000,
    buyingPrice: 80000,
  },
  {
    id: 'tab_prod_22',
    sku: 'TFC-022',
    name: 'C24/7',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 160000,
    buyingPrice: 80000,
  },
  {
    id: 'tab_prod_23',
    sku: 'TFC-023',
    name: 'CONCEPTION Support Capsules',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_24',
    sku: 'TFC-024',
    name: 'Garlic Oil Soft Capsule',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_25',
    sku: 'TFC-025',
    name: 'Vaginal Probiotic',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_26',
    sku: 'TFC-026',
    name: 'Fertility Female Support',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_27',
    sku: 'TFC-027',
    name: 'Women Probiotic Gummies',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_28',
    sku: 'TFC-028',
    name: 'Folic Acid',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_29',
    sku: 'TFC-029',
    name: 'Menopause Support',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_30',
    sku: 'TFC-030',
    name: 'Ovarian Support',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_31',
    sku: 'TFC-031',
    name: 'Happy Hormones PCOS Multivitamin',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_32',
    sku: 'TFC-032',
    name: 'Myo & D-Chiro Inostol',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_33',
    sku: 'TFC-033',
    name: 'VAGINAL MOISTURE MOOD',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_34',
    sku: 'TFC-034',
    name: 'FIBROID Tablet Candy',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_35',
    sku: 'TFC-035',
    name: 'UBIQUINOL Q10',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_36',
    sku: 'TFC-036',
    name: 'Female Power',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_37',
    sku: 'TFC-037',
    name: 'Fertility Tea Fibroid/ womb tea',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 20000,
  },
  {
    id: 'tab_prod_38',
    sku: 'TFC-038',
    name: 'Prenatal Vitamin Fertility',
    category: 'Fertility Medicine',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_39',
    sku: 'TFC-039',
    name: 'Omega 3',
    category: 'Supplements',
    description: '',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
  {
    id: 'tab_prod_40',
    sku: 'TFC-040',
    name: 'Clomid 50mg (10 tablets)',
    category: 'Fertility Medicine',
    description:
      'Ovulation induction tablets prescribed during fertility treatment. Price shown is per pack.',
    sellingPrice: 45000,
    buyingPrice: 30000,
    requiresPrescription: true,
  },
  {
    id: 'tab_prod_41',
    sku: 'TFC-041',
    name: 'Ovulation Test Kit (5 strips)',
    category: 'Test Kits',
    description: 'Home ovulation predictor strips to help identify your fertile days.',
    sellingPrice: 80000,
    buyingPrice: 15000,
  },
  {
    id: 'tab_prod_42',
    sku: 'TFC-042',
    name: 'Folic Acid 5mg (30 tablets)',
    category: 'Supplements',
    description: 'Daily folic acid supplement recommended before and during early pregnancy.',
    sellingPrice: 80000,
    buyingPrice: 30000,
  },
];

export function isTabasamuTenant(tenant: Pick<Tenant, 'name'> | null | undefined): boolean {
  if (!tenant?.name) return false;
  return tenant.name.toLowerCase().includes('tabasamu');
}

function findMatchingExistingProduct(
  item: TabasamuCatalogItem,
  existingProducts: Product[]
): Product | undefined {
  const byId = existingProducts.find((p) => p.id === item.id);
  if (byId) return byId;
  // Exact name + category match preserves distinct entries like
  // "OMEGA 3 FISH OIL" vs "Omega 3 Fish Oil" and "Nature Made Magnesium" (Fertility Medicine vs Supplements)
  return existingProducts.find(
    (p) =>
      p.name.trim() === item.name.trim() &&
      (p.category || '').trim().toLowerCase() === item.category.toLowerCase()
  );
}

export function getTabasamuCatalogMissingCount(existingProducts: Product[]): number {
  return TABASAMU_PRODUCT_CATALOG.filter((item) => !findMatchingExistingProduct(item, existingProducts))
    .length;
}

export async function syncTabasamuProductCatalog(
  tenant: Pick<Tenant, 'id' | 'name' | 'currency'>,
  existingProducts: Product[],
  existingCosts: ProductCost[],
  isOwnerOrAdmin: boolean
): Promise<{ createdCount: number; costBackfilledCount: number; skippedCount: number; failedCount: number }> {
  const costIds = new Set(existingCosts.map((c) => c.productId));
  let createdCount = 0;
  let costBackfilledCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  const tenantMeta = { id: tenant.id, name: tenant.name, currency: tenant.currency || 'TZS' };

  // Process in small batches of 6 for speed and Firestore rate-limit safety
  const BATCH_SIZE = 6;
  for (let i = 0; i < TABASAMU_PRODUCT_CATALOG.length; i += BATCH_SIZE) {
    const chunk = TABASAMU_PRODUCT_CATALOG.slice(i, i + BATCH_SIZE);
    await Promise.all(
      chunk.map(async (item) => {
        const existing = findMatchingExistingProduct(item, existingProducts);
        if (existing) {
          skippedCount++;
          if (isOwnerOrAdmin && !costIds.has(existing.id)) {
            try {
              await saveProductCost(tenant.id, existing.id, item.buyingPrice, item.buyingPrice);
              costBackfilledCount++;
            } catch {
              // ignore non-fatal cost backfill error
            }
          }
          return;
        }
        try {
          await createProduct(
            tenant.id,
            {
              id: item.id,
              sku: item.sku,
              name: item.name,
              category: item.category,
              description: item.description,
              purchasePrice: item.buyingPrice,
              suggestedBuyingPrice: item.buyingPrice,
              sellingPrice: item.sellingPrice,
              stockQuantity: 0,
              lowStockThreshold: 5,
              expiryDate: '',
              unit: 'pack',
              isPublic: true,
              requiresPrescription: Boolean(item.requiresPrescription),
              hideWhenOutOfStock: false,
              showOutOfStock: false,
            },
            { isOwnerOrAdmin, tenantMeta }
          );
          createdCount++;
        } catch {
          failedCount++;
        }
      })
    );
  }

  return { createdCount, costBackfilledCount, skippedCount, failedCount };
}
