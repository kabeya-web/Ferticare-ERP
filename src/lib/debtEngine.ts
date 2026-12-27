import type { Customer, Debt, DebtPayment, Sale } from '../types/erp';

export interface CustomerDebtLedgerEntry {
  ledgerKey: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  totalSalesCount: number;
  totalSalesAmount: number;
  paidAtSale: number;
  debtRepayments: number;
  advancePayments: number;
  approvedAdjustments: number;
  reversedPayments: number;
  totalAllocatedPayments: number;
  /** Outstanding debt strictly owed on unpaid/partial sales & open debt accounts (never negative). */
  outstandingBalance: number;
  /** Unallocated customer advance / credit balance (when advance payments exceed current dues). */
  advanceCreditBalance: number;
  sales: Sale[];
  debts: Debt[];
  payments: DebtPayment[];
  flags: string[];
  lastActivityDate: string;
}

export interface DebtLedgerSummary {
  ledgers: CustomerDebtLedgerEntry[];
  totalOutstandingDebt: number;
  totalAdvanceCredits: number;
  totalDebtAccountsWithBalance: number;
  flaggedAccountsCount: number;
}

function normalizePhoneDigits(phone?: string): string {
  return (phone || '').replace(/\D+/g, '').slice(-9);
}

/**
 * Generates an exact customer grouping key.
 * Strictly NEVER merges different customer IDs or vaguely similar names.
 */
function resolveLedgerKey(customerId?: string, name?: string, phone?: string): string {
  const cid = (customerId || '').trim();
  if (cid) return `id:${cid}`;
  const cleanName = (name || 'Walk-in').trim().toLowerCase();
  const phoneTail = normalizePhoneDigits(phone);
  return `exact:${cleanName}::${phoneTail}`;
}

/**
 * Accurate per-customer debt reconciliation engine.
 * - Excludes cancelled sales from receivables.
 * - Distinguishes payment purposes: current_sale, previous_debt, advance_payment, partial_payment, adjustment, reversal.
 * - Never blindly subtracts all payments from all sales (preserves advance credits separately from debt balances).
 * - Flags accounting inconsistencies (e.g., open debt document vs sale balance mismatch or reversed payments) without deleting data.
 */
export function buildCustomerDebtLedger(
  customers: Customer[],
  sales: Sale[],
  debts: Debt[],
  debtPayments: DebtPayment[]
): DebtLedgerSummary {
  const map = new Map<string, CustomerDebtLedgerEntry>();
  const customerById = new Map<string, Customer>();

  for (const c of customers) {
    customerById.set(c.id, c);
  }

  const ensureEntry = (
    customerId: string,
    customerName: string,
    customerPhone: string
  ): CustomerDebtLedgerEntry => {
    const known = customerId ? customerById.get(customerId) : undefined;
    const key = resolveLedgerKey(
      known ? known.id : customerId,
      known ? known.fullName : customerName,
      known ? known.phone : customerPhone
    );
    let entry = map.get(key);
    if (!entry) {
      entry = {
        ledgerKey: key,
        customerId: known ? known.id : customerId || '',
        customerName: (known ? known.fullName : customerName || 'Walk-in Customer').trim(),
        customerPhone: (known ? known.phone : customerPhone || '').trim(),
        totalSalesCount: 0,
        totalSalesAmount: 0,
        paidAtSale: 0,
        debtRepayments: 0,
        advancePayments: 0,
        approvedAdjustments: 0,
        reversedPayments: 0,
        totalAllocatedPayments: 0,
        outstandingBalance: 0,
        advanceCreditBalance: 0,
        sales: [],
        debts: [],
        payments: [],
        flags: [],
        lastActivityDate: '',
      };
      map.set(key, entry);
    } else if (!entry.customerPhone && customerPhone) {
      entry.customerPhone = customerPhone.trim();
    }
    return entry;
  };

  // Track which sales already have a dedicated debt record to prevent double counting
  const debtBySaleId = new Map<string, Debt>();
  for (const d of debts) {
    if (d.saleId) debtBySaleId.set(d.saleId, d);
    const entry = ensureEntry(d.customerId, d.customerName, d.customerPhone);
    entry.debts.push(d);
    if (d.dueDate && d.dueDate > entry.lastActivityDate) {
      entry.lastActivityDate = d.dueDate;
    }
  }

  for (const s of sales) {
    if (s.status === 'cancelled') continue;
    const entry = ensureEntry(s.customerId, s.customerName, s.customerPhone || '');
    entry.sales.push(s);
    entry.totalSalesCount += 1;
    entry.totalSalesAmount += Number(s.totalAmount) || 0;
    entry.paidAtSale += Number(s.amountPaid) || 0;
    if (s.saleDate && s.saleDate > entry.lastActivityDate) {
      entry.lastActivityDate = s.saleDate;
    }
  }

  for (const p of debtPayments) {
    const entry = ensureEntry(p.customerId, p.customerName, '');
    entry.payments.push(p);
    const amt = Number(p.amount) || 0;
    const purpose =
      p.purpose ||
      (p.source === 'advance_payment'
        ? 'advance_payment'
        : p.source === 'sale_payment'
          ? 'current_sale'
          : 'previous_debt');

    if (p.status === 'reversed' || purpose === 'reversal') {
      entry.reversedPayments += amt;
    } else if (purpose === 'advance_payment') {
      entry.advancePayments += amt;
    } else if (purpose === 'adjustment') {
      entry.approvedAdjustments += amt;
    } else if (purpose === 'previous_debt' || purpose === 'partial_payment') {
      entry.debtRepayments += amt;
    } else if (purpose === 'current_sale') {
      // Already accounted in sale.amountPaid unless unlinked
      if (!p.saleId && !p.debtId) {
        entry.debtRepayments += amt;
      }
    }

    const pDate = p.paidDate || '';
    if (pDate && pDate > entry.lastActivityDate) {
      entry.lastActivityDate = pDate;
    }
  }

  const ledgers: CustomerDebtLedgerEntry[] = [];
  let totalOutstandingDebt = 0;
  let totalAdvanceCredits = 0;
  let totalDebtAccountsWithBalance = 0;
  let flaggedAccountsCount = 0;

  for (const entry of map.values()) {
    // Reconcile per-debt & per-sale outstanding balances without double-counting
    let debtDocOutstanding = 0;
    for (const d of entry.debts) {
      const computedBal = Math.max(0, (Number(d.originalAmount) || 0) - (Number(d.amountPaid) || 0));
      const storedBal = Math.max(0, Number(d.balance) || 0);
      if (Math.abs(computedBal - storedBal) > 1) {
        entry.flags.push(
          `Debt ${d.id.slice(0, 6)} balance mismatch (stored ${storedBal.toLocaleString()} vs computed ${computedBal.toLocaleString()})`
        );
      }
      if (d.status !== 'settled' && storedBal > 0) {
        debtDocOutstanding += storedBal;
      } else if (d.status === 'settled' && storedBal > 0) {
        entry.flags.push(`Debt ${d.id.slice(0, 6)} marked settled but has balance ${storedBal.toLocaleString()}`);
      }
    }

    // Any unpaid/partial sale that does NOT have a linked debt doc still contributes its balanceDue
    let unlinkedSaleBalance = 0;
    for (const s of entry.sales) {
      const saleBal = Math.max(0, Number(s.balanceDue) || 0);
      const linkedDebt = debtBySaleId.get(s.id);
      if (linkedDebt) {
        // Cross-check sale balanceDue against linked debt balance
        if (Math.abs(saleBal - (Number(linkedDebt.balance) || 0)) > 1 && linkedDebt.status !== 'settled') {
          entry.flags.push(
            `Receipt ${s.receiptNumber} balance (${saleBal.toLocaleString()}) differs from debt record (${(Number(linkedDebt.balance) || 0).toLocaleString()})`
          );
        }
      } else if (saleBal > 0) {
        unlinkedSaleBalance += saleBal;
      }
    }

    const rawOutstanding = Math.max(0, debtDocOutstanding + unlinkedSaleBalance - entry.approvedAdjustments);
    entry.outstandingBalance = Math.round(rawOutstanding);
    entry.advanceCreditBalance = Math.round(entry.advancePayments);
    entry.totalAllocatedPayments = Math.round(entry.paidAtSale + entry.debtRepayments + entry.advancePayments);

    if (entry.reversedPayments > 0) {
      entry.flags.push(`Contains ${entry.reversedPayments.toLocaleString()} TZS in reversed payments`);
    }

    // Check potential over-payment on any single sale
    for (const s of entry.sales) {
      if ((Number(s.amountPaid) || 0) > (Number(s.totalAmount) || 0) + 1) {
        entry.flags.push(`Receipt ${s.receiptNumber} amount paid exceeds sale total`);
      }
    }

    if (entry.outstandingBalance > 0) {
      totalOutstandingDebt += entry.outstandingBalance;
      totalDebtAccountsWithBalance += 1;
    }
    if (entry.advanceCreditBalance > 0) {
      totalAdvanceCredits += entry.advanceCreditBalance;
    }
    if (entry.flags.length > 0) {
      flaggedAccountsCount += 1;
    }

    // Include customers who have debts, unpaid sales, payments, or flags
    if (entry.debts.length > 0 || entry.outstandingBalance > 0 || entry.advanceCreditBalance > 0 || entry.payments.length > 0 || entry.flags.length > 0) {
      ledgers.push(entry);
    }
  }

  ledgers.sort((a, b) => b.outstandingBalance - a.outstandingBalance || b.totalSalesAmount - a.totalSalesAmount);

  return {
    ledgers,
    totalOutstandingDebt,
    totalAdvanceCredits,
    totalDebtAccountsWithBalance,
    flaggedAccountsCount,
  };
}
