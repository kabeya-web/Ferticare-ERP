import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileImage,
  MessageCircle,
  MessageSquare,
  Phone,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import {
  completeOrderIdempotently,
  reviewOrderPrescription,
  updateOrderStatus,
} from '../lib/firestoreService';
import { formatDateTime, formatMoney, isSafeMediaUrl, normalizeTanzanianPhone } from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import {
  ORDER_STATUS_LABELS,
  type CustomerOrder,
  type OrderStatus,
  type PaymentMethod,
  type Product,
  type ProductCost,
  type Tenant,
} from '../types/erp';

interface OrdersViewProps {
  tenant: Tenant;
  orders: CustomerOrder[];
  products: Product[];
  productCosts: ProductCost[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type OrderFilterTab = 'open' | 'pending' | 'prescription' | 'accepted' | 'ready' | 'completed' | 'cancelled' | 'all';

export const OrdersView: React.FC<OrdersViewProps> = ({
  tenant,
  orders,
  products,
  productCosts,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [filterTab, setFilterTab] = useState<OrderFilterTab>('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedOrder, setSelectedOrder] = useState<CustomerOrder | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [amountPaid, setAmountPaid] = useState('');
  const [rxNotes, setRxNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const productsMap = useMemo(() => {
    const m: Record<string, Product> = {};
    for (const p of products) m[p.id] = p;
    return m;
  }, [products]);

  const productCostsMap = useMemo(() => {
    const m: Record<string, ProductCost> = {};
    for (const c of productCosts) m[c.productId] = c;
    return m;
  }, [productCosts]);

  const counts = useMemo(() => {
    return {
      open: orders.filter((o) => o.status !== 'completed' && o.status !== 'cancelled').length,
      pending: orders.filter((o) => o.status === 'pending').length,
      prescription: orders.filter((o) => o.status === 'prescription_review' || (o.requiresPrescription && o.prescriptionStatus === 'pending')).length,
      accepted: orders.filter((o) => o.status === 'accepted' || o.status === 'confirmed' || o.status === 'preparing' || o.status === 'processing').length,
      ready: orders.filter((o) => o.status === 'ready_pickup' || o.status === 'ready_delivery').length,
      completed: orders.filter((o) => o.status === 'completed').length,
      cancelled: orders.filter((o) => o.status === 'cancelled').length,
      all: orders.length,
    };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (filterTab === 'open' && (o.status === 'completed' || o.status === 'cancelled')) return false;
      if (filterTab === 'pending' && o.status !== 'pending') return false;
      if (filterTab === 'prescription' && !(o.status === 'prescription_review' || (o.requiresPrescription && o.prescriptionStatus === 'pending'))) return false;
      if (filterTab === 'accepted' && !['accepted', 'confirmed', 'preparing', 'processing'].includes(o.status)) return false;
      if (filterTab === 'ready' && !['ready_pickup', 'ready_delivery'].includes(o.status)) return false;
      if (filterTab === 'completed' && o.status !== 'completed') return false;
      if (filterTab === 'cancelled' && o.status !== 'cancelled') return false;
      if (q) {
        const hitNum = o.orderNumber.toLowerCase().includes(q);
        const hitCust = o.customerName.toLowerCase().includes(q) || o.customerPhone.toLowerCase().includes(q);
        const hitItem = o.items.some((i) => i.name.toLowerCase().includes(q));
        if (!hitNum && !hitCust && !hitItem) return false;
      }
      return true;
    });
  }, [orders, filterTab, search]);

  const paginatedOrders = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const handleRxDecision = async (order: CustomerOrder, decision: 'approved' | 'rejected') => {
    if (!canWrite) return;
    setBusy(true);
    setFeedback(null);
    try {
      await reviewOrderPrescription(order, decision, rxNotes.trim() || undefined);
      setRxNotes('');
      setSelectedOrder(null);
      setFeedback({
        type: 'ok',
        text: `Prescription ${decision} for order ${order.orderNumber}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to review prescription.' });
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = async (order: CustomerOrder, nextStatus: OrderStatus, customNotes?: string) => {
    if (!canWrite) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateOrderStatus(order, {
        status: nextStatus,
        ...(customNotes ? { notes: customNotes } : {}),
      });
      setSelectedOrder({ ...order, status: nextStatus, ...(customNotes ? { notes: customNotes } : {}) });
      setShowRejectBox(false);
      setRejectReason('');
      setFeedback({
        type: 'ok',
        text: `Order ${order.orderNumber} updated to ${ORDER_STATUS_LABELS[nextStatus] || nextStatus}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update order status.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOrder = async (order: CustomerOrder) => {
    if (!canWrite) return;
    setBusy(true);
    setFeedback(null);
    try {
      const paid = amountPaid === '' ? order.totalAmount : Math.min(order.totalAmount, Math.max(0, Number(amountPaid) || 0));
      const res = await completeOrderIdempotently(tenant, order, {
        productsMap,
        productCostsMap: isOwner ? productCostsMap : undefined,
        isOwnerOrAdmin: isOwner,
        amountPaid: paid,
        paymentMethod,
      });
      setSelectedOrder(null);
      setAmountPaid('');
      setFeedback({
        type: 'ok',
        text: `Order ${order.orderNumber} completed! Single Sale & Receipt generated: ${res.receiptNumber}`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Order completion failed.' });
    } finally {
      setBusy(false);
    }
  };

  const statusTone = (status: OrderStatus) => {
    if (status === 'completed') return 'text-emerald-700 dark:text-emerald-400';
    if (status === 'cancelled') return 'text-rose-600 dark:text-rose-400';
    if (status === 'prescription_review') return 'text-purple-700 dark:text-purple-400';
    if (status === 'ready_pickup' || status === 'ready_delivery') return 'text-sky-700 dark:text-sky-400';
    return 'text-amber-700 dark:text-amber-400';
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="FULFILMENT & PRESCRIPTION QUEUE"
        title="Orders"
        subtitle="Review customer marketplace orders, verify prescriptions before dispensing, and complete into a single receipt."
        icon={<ClipboardCheck className="w-4 h-4 text-white" />}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="OPEN ORDERS"
          value={counts.open}
          sub={`${counts.pending} pending review`}
          icon={<ClipboardCheck className="w-5 h-5" />}
        />
        <ErpStatCard
          label="PRESCRIPTION QUEUE"
          value={counts.prescription}
          sub="Awaiting pharmacist verification"
          icon={<ShieldAlert className="w-5 h-5" />}
          tone="violet"
        />
        <ErpStatCard
          label="READY FOR PICKUP / DELIVERY"
          value={counts.ready}
          sub="Packed and awaiting handover"
          icon={<Eye className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="COMPLETED ORDERS"
          value={counts.completed}
          sub={`${counts.all} total orders received`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
      </div>

      {!canWrite && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['open', `Open (${counts.open})`],
              ['pending', `Pending (${counts.pending})`],
              ['prescription', `Prescription (${counts.prescription})`],
              ['accepted', `Accepted (${counts.accepted})`],
              ['ready', `Ready (${counts.ready})`],
              ['completed', `Completed (${counts.completed})`],
              ['cancelled', `Rejected / Cancelled (${counts.cancelled})`],
              ['all', `Order History (${counts.all})`],
            ] as Array<[OrderFilterTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterTab(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                filterTab === key
                  ? 'bg-[#132B67] text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order #, customer, medicine..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
          />
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
        {filtered.length === 0 ? (
          <ErpEmptyState
            icon={<ClipboardCheck className="w-6 h-6" />}
            title="No orders in this queue"
            description="Customer orders placed from your online shop will appear here automatically."
          />
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Placed</th>
                  <th className="px-4 py-3">Medicines</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono-num text-xs font-semibold text-[#132B67] dark:text-sky-400 whitespace-nowrap">
                      {o.orderNumber}
                      {o.requiresPrescription && (
                        <div className="text-[10px] font-sans font-semibold text-purple-600 dark:text-purple-400">
                          Rx: {o.prescriptionStatus || 'pending'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-white">{o.customerName}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num">{o.customerPhone}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(o.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 max-w-[220px] truncate">
                      {o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {formatMoney(o.totalAmount, cur)}
                    </td>
                    <td className={`px-4 py-3 text-xs font-semibold whitespace-nowrap ${statusTone(o.status)}`}>
                      {ORDER_STATUS_LABELS[o.status] || o.status}
                      {o.completedReceiptNumber && (
                        <div className="text-[10px] font-mono-num text-slate-500">{o.completedReceiptNumber}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOrder(o);
                          setAmountPaid(String(o.totalAmount));
                          setRxNotes('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-400 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ErpTablePagination
            totalItems={filtered.length}
            currentPage={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
          </>
        )}
      </div>

      {/* ORDER REVIEW, PRESCRIPTION APPROVAL & IDEMPOTENT COMPLETION MODAL */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white font-mono-num">
                  Order {selectedOrder.orderNumber}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedOrder.customerName} · {selectedOrder.customerPhone} ·{' '}
                  {selectedOrder.fulfilmentType === 'delivery' ? 'Delivery' : 'Store Collection'}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedOrder(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Direct Contact Customer Action Bar */}
              {selectedOrder.customerPhone && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5">
                  <div className="text-xs text-slate-700 dark:text-slate-200">
                    <span className="font-semibold">Contact Customer:</span>{' '}
                    <span className="font-mono-num">{selectedOrder.customerPhone}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={`tel:${selectedOrder.customerPhone}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 rounded-lg"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call
                    </a>
                    {(() => {
                      const waNum = normalizeTanzanianPhone(selectedOrder.customerPhone);
                      if (!waNum) return null;
                      const waMsg = encodeURIComponent(
                        `Hello ${selectedOrder.customerName}, regarding your order ${selectedOrder.orderNumber} at ${tenant.name}.`
                      );
                      return (
                        <a
                          href={`https://wa.me/${waNum}?text=${waMsg}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 rounded-lg"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      );
                    })()}
                    <a
                      href={`sms:${selectedOrder.customerPhone}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 rounded-lg"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      SMS
                    </a>
                  </div>
                </div>
              )}

              {selectedOrder.deliveryAddress && (
                <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-xl p-3">
                  <strong>Delivery Address:</strong> {selectedOrder.deliveryAddress}
                </div>
              )}

              {/* Prescription Review Box */}
              {selectedOrder.requiresPrescription && (
                <div className="rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50/70 dark:bg-purple-950/30 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-purple-900 dark:text-purple-200">
                      <ShieldAlert className="w-4 h-4 text-purple-600" />
                      Prescription-Only Medicine Verification
                    </div>
                    <span className="text-xs font-semibold uppercase text-purple-700 dark:text-purple-300">
                      Status: {selectedOrder.prescriptionStatus || 'pending'}
                    </span>
                  </div>

                  {selectedOrder.prescriptionUrl && isSafeMediaUrl(selectedOrder.prescriptionUrl) ? (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-purple-800 dark:text-purple-300 flex items-center gap-1">
                        <FileImage className="w-3.5 h-3.5" />
                        Attached Prescription
                      </div>
                      <img
                        src={selectedOrder.prescriptionUrl}
                        alt="Customer prescription"
                        className="max-h-64 rounded-lg border border-purple-200 dark:border-purple-700 object-contain bg-white"
                      />
                    </div>
                  ) : (
                    <p className="text-xs text-purple-800 dark:text-purple-300">
                      No prescription image attached yet. Contact customer before approving.
                    </p>
                  )}

                  {selectedOrder.prescriptionNotes && (
                    <p className="text-xs text-slate-700 dark:text-slate-300">
                      <strong>Customer Rx Note:</strong> {selectedOrder.prescriptionNotes}
                    </p>
                  )}

                  {selectedOrder.prescriptionReviewedBy && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Reviewed by {selectedOrder.prescriptionReviewedBy} ({selectedOrder.prescriptionReviewedAt?.slice(0, 10)})
                    </p>
                  )}

                  {canWrite && selectedOrder.prescriptionStatus === 'pending' && selectedOrder.status !== 'cancelled' && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={rxNotes}
                        onChange={(e) => setRxNotes(e.target.value)}
                        placeholder="Pharmacist verification notes (optional)..."
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-700 rounded-lg"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRxDecision(selectedOrder, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          Approve Prescription
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRxDecision(selectedOrder, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject &amp; Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Ordered Medicines */}
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Medicine</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedOrder.items.map((item, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                          {item.name}
                          {item.requiresPrescription && (
                            <span className="ml-1.5 text-[10px] font-bold text-purple-600">Rx</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num">{item.qty}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatMoney(item.unitPrice, cur)}</td>
                        <td className="px-3 py-2 text-right font-mono-num font-semibold">{formatMoney(item.total, cur)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 flex justify-between text-xs font-bold">
                  <span>Order Total</span>
                  <span className="font-mono-num text-[#0F2557] dark:text-sky-400">
                    {formatMoney(selectedOrder.totalAmount, cur)}
                  </span>
                </div>
              </div>

              {/* Completed banner OR Action Workflow */}
              {selectedOrder.status === 'completed' ? (
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Completed — Linked Sale Receipt:{' '}
                    <strong className="font-mono-num">{selectedOrder.completedReceiptNumber || selectedOrder.completedSaleId}</strong>.
                    Duplicate completion is locked.
                  </span>
                </div>
              ) : selectedOrder.status === 'cancelled' ? (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-4 text-xs text-rose-800 dark:text-rose-200">
                  This order was cancelled.
                </div>
              ) : canWrite ? (
                <div className="space-y-4">
                  {/* Stage buttons */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusUpdate(selectedOrder, 'accepted')}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                    >
                      Mark Accepted
                    </button>
                    <button
                      type="button"
                      disabled={busy || (selectedOrder.requiresPrescription && selectedOrder.prescriptionStatus !== 'approved')}
                      onClick={() => handleStatusUpdate(selectedOrder, 'ready_pickup')}
                      className="px-3 py-1.5 text-xs font-semibold bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 hover:bg-sky-100 disabled:opacity-40 rounded-lg"
                    >
                      Ready for Pickup
                    </button>
                    <button
                      type="button"
                      disabled={busy || (selectedOrder.requiresPrescription && selectedOrder.prescriptionStatus !== 'approved')}
                      onClick={() => handleStatusUpdate(selectedOrder, 'ready_delivery')}
                      className="px-3 py-1.5 text-xs font-semibold bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 hover:bg-sky-100 disabled:opacity-40 rounded-lg"
                    >
                      Ready for Delivery
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowRejectBox((v) => !v)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 rounded-lg"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject / Cancel Order
                    </button>
                  </div>

                  {showRejectBox && (
                    <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-3.5 space-y-2.5">
                      <label className="block text-xs font-semibold text-rose-900 dark:text-rose-200">
                        Reason for rejecting / cancelling order (shared with customer)
                      </label>
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="e.g., Item temporarily unavailable, incorrect prescription, customer requested cancellation..."
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-700 rounded-lg"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowRejectBox(false);
                            setRejectReason('');
                          }}
                          className="px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                        >
                          Keep Order
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleStatusUpdate(
                              selectedOrder,
                              'cancelled',
                              rejectReason.trim()
                                ? `Rejected by shop: ${rejectReason.trim()}`
                                : selectedOrder.notes || 'Rejected by shop'
                            )
                          }
                          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                        >
                          Confirm Reject Order
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Idempotent Completion Panel */}
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Complete Order → Generate Single Sale &amp; Receipt (Deducts Stock Once)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Amount Paid ({cur})
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={selectedOrder.totalAmount}
                          value={amountPaid}
                          onChange={(e) => setAmountPaid(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Payment Method
                        </label>
                        <select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        >
                          <option value="cash">Cash</option>
                          <option value="mobile_money">Mobile Money</option>
                          <option value="bank_transfer">Bank Transfer</option>
                          <option value="card">Card</option>
                          <option value="credit">Credit</option>
                        </select>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={
                        busy ||
                        (Boolean(selectedOrder.requiresPrescription) &&
                          selectedOrder.prescriptionStatus !== 'approved')
                      }
                      onClick={() => handleCompleteOrder(selectedOrder)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-xl"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {busy ? 'Processing...' : 'Complete Order & Issue Receipt'}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
