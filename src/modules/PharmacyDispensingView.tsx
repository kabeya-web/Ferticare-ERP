import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Edit3,
  PackageCheck,
  Pill,
  Plus,
  Search,
  ShieldAlert,
  Truck,
  X,
} from 'lucide-react';
import {
  createPharmacyPurchaseOrder,
  createPrescription,
  dispensePrescriptionAtomic,
  modifyPrescriptionWithReason,
  receivePharmacyPurchaseOrder,
  verifyPrescription,
} from '../lib/healthcareService';
import { checkMedicineDispenseSafety } from '../lib/healthcareEngines';
import { formatMoney, todayIsoDate } from '../lib/format';
import { BankStylePatientCard, PatientCardModal } from '../components/BankStylePatientCard';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import type {
  PatientRecord,
  PharmacyPurchaseOrder,
  PrescriptionItem,
  PrescriptionRecord,
  Product,
  Supplier,
  Tenant,
} from '../types/erp';

interface PharmacyDispensingViewProps {
  tenant: Tenant;
  products: Product[];
  patients: PatientRecord[];
  prescriptions: PrescriptionRecord[];
  purchaseOrders: PharmacyPurchaseOrder[];
  suppliers: Supplier[];
  canDispense: boolean;
  canManagePO: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type PharmacyTab = 'queue' | 'patient_cards' | 'history' | 'purchase_orders' | 'expiry_watch';

export const PharmacyDispensingView: React.FC<PharmacyDispensingViewProps> = ({
  tenant,
  products,
  patients,
  prescriptions,
  purchaseOrders,
  suppliers,
  canDispense,
  canManagePO,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [tab, setTab] = useState<PharmacyTab>('queue');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Dispense Modal State
  const [dispenseRx, setDispenseRx] = useState<PrescriptionRecord | null>(null);
  const [dispenseQtyMap, setDispenseQtyMap] = useState<Record<number, number>>({});
  const [cardPatient, setCardPatient] = useState<PatientRecord | null>(null);

  // Modify Prescription Modal (Mandatory Reason)
  const [modifyRx, setModifyRx] = useState<PrescriptionRecord | null>(null);
  const [modifyItems, setModifyItems] = useState<PrescriptionItem[]>([]);
  const [modifyReason, setModifyReason] = useState('');

  // Quick Walk-in / Manual Rx Modal
  const [newRxOpen, setNewRxOpen] = useState(false);
  const [rxPatientId, setRxPatientId] = useState('');
  const [rxNotes, setRxNotes] = useState('');
  const [rxItems, setRxItems] = useState<PrescriptionItem[]>([
    {
      productId: '',
      medicineName: '',
      dosage: '1 tab',
      frequency: 'TDS',
      duration: '5 days',
      instructions: 'After meals',
      quantityPrescribed: 1,
      quantityDispensed: 0,
      unitPrice: 0,
    },
  ]);

  // Purchase Order Modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poSupplierName, setPoSupplierName] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState(todayIsoDate());
  const [poNotes, setPoNotes] = useState('');
  const [poItems, setPoItems] = useState<PharmacyPurchaseOrder['items']>([
    {
      productId: '',
      productName: '',
      batchNumber: '',
      expiryDate: '',
      qtyOrdered: 10,
      qtyReceived: 0,
      unitCost: 0,
      totalCost: 0,
    },
  ]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const patientMap = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);

  const filteredPatients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.patientNumber.toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.insuranceMembershipNo || '').toLowerCase().includes(q)
    );
  }, [patients, search]);

  const expiryAlerts = useMemo(() => {
    const today = todayIsoDate();
    const soonDate = new Date();
    soonDate.setDate(soonDate.getDate() + 90);
    const soonIso = soonDate.toISOString().slice(0, 10);

    const expired: Product[] = [];
    const expiringSoon: Product[] = [];
    const outOfStock: Product[] = [];

    for (const p of products) {
      if (p.stockQuantity <= 0) outOfStock.push(p);
      if (p.expiryDate && p.expiryDate.trim()) {
        if (p.expiryDate.trim() <= today) expired.push(p);
        else if (p.expiryDate.trim() <= soonIso) expiringSoon.push(p);
      }
    }
    return { expired, expiringSoon, outOfStock };
  }, [products]);

  const queueRx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prescriptions.filter((r) => {
      const inQueue = r.status === 'pending' || r.status === 'verified' || r.status === 'partially_dispensed';
      if (!inQueue) return false;
      if (!q) return true;
      return (
        r.prescriptionNumber.toLowerCase().includes(q) ||
        r.patientName.toLowerCase().includes(q) ||
        r.patientNumber.toLowerCase().includes(q) ||
        r.prescribedByName.toLowerCase().includes(q)
      );
    });
  }, [prescriptions, search]);

  const historyRx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prescriptions.filter((r) => {
      const done = r.status === 'dispensed' || r.status === 'cancelled';
      if (!done) return false;
      if (!q) return true;
      return (
        r.prescriptionNumber.toLowerCase().includes(q) ||
        r.patientName.toLowerCase().includes(q) ||
        r.patientNumber.toLowerCase().includes(q)
      );
    });
  }, [prescriptions, search]);

  const openDispenseModal = (rx: PrescriptionRecord) => {
    const initial: Record<number, number> = {};
    rx.items.forEach((item, idx) => {
      initial[idx] = Math.max(0, item.quantityPrescribed - item.quantityDispensed);
    });
    setDispenseQtyMap(initial);
    setDispenseRx(rx);
    setFeedback(null);
  };

  const handleVerifyRx = async (rx: PrescriptionRecord) => {
    if (!canDispense) return;
    setBusy(true);
    setFeedback(null);
    try {
      await verifyPrescription(tenant.id, rx.id);
      await onRefresh();
      setFeedback({ type: 'ok', text: `Prescription ${rx.prescriptionNumber} verified by pharmacist.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDispense = async () => {
    if (!dispenseRx || !canDispense) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await dispensePrescriptionAtomic(tenant.id, dispenseRx, dispenseQtyMap);
      setDispenseRx(null);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Dispensed ${res.dispensedUnits} units on ${dispenseRx.prescriptionNumber} — Status: ${res.status.replace('_', ' ').toUpperCase()}. Inventory & stock movements updated automatically.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Dispensing blocked or failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveModifiedRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modifyRx || !canDispense) return;
    setBusy(true);
    setFeedback(null);
    try {
      await modifyPrescriptionWithReason(tenant.id, modifyRx, modifyItems, modifyReason);
      setModifyRx(null);
      setModifyReason('');
      await onRefresh();
      setFeedback({ type: 'ok', text: `Prescription ${modifyRx.prescriptionNumber} updated with audited clinical reason.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not update prescription.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canDispense) return;
    const patient = patients.find((p) => p.id === rxPatientId);
    if (!patient) {
      setFeedback({ type: 'err', text: 'Select a registered patient first.' });
      return;
    }
    const validItems = rxItems.filter((i) => i.medicineName.trim() && i.quantityPrescribed > 0);
    if (validItems.length === 0) {
      setFeedback({ type: 'err', text: 'Add at least one medicine to the prescription.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await createPrescription(
        tenant.id,
        {
          patient,
          department: 'Pharmacy',
          items: validItems,
          notes: rxNotes,
        },
        prescriptions.length
      );
      setNewRxOpen(false);
      setRxPatientId('');
      setRxNotes('');
      await onRefresh();
      setFeedback({ type: 'ok', text: `Prescription created for ${patient.fullName} and added to dispensing queue.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create prescription.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManagePO) return;
    const validItems = poItems.filter((i) => i.productName.trim() && i.qtyOrdered > 0);
    if (!poSupplierName.trim() || validItems.length === 0) {
      setFeedback({ type: 'err', text: 'Supplier name and at least one purchase order item are required.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await createPharmacyPurchaseOrder(
        tenant.id,
        {
          supplierId: poSupplierId,
          supplierName: poSupplierName,
          expectedDate: poExpectedDate,
          items: validItems.map((i) => ({ ...i, totalCost: i.qtyOrdered * i.unitCost })),
          notes: poNotes,
        },
        purchaseOrders.length
      );
      setPoModalOpen(false);
      setPoNotes('');
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Pharmacy purchase order recorded.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create purchase order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReceivePO = async (po: PharmacyPurchaseOrder) => {
    if (!canManagePO || po.status === 'received') return;
    setBusy(true);
    setFeedback(null);
    try {
      await receivePharmacyPurchaseOrder(tenant.id, po, products);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Goods Received for ${po.poNumber}! Inventory stock, batch numbers, and expiry dates updated.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to receive goods.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <ErpPageHero
        eyebrow="PHARMACY & DISPENSING"
        title="Prescription Dispensing, Batch Safety & Procurement"
        subtitle="Verify incoming doctor prescriptions, enforce zero-tolerance blocks on expired or out-of-stock medicine batches, log audited modifications, and receive supplier purchase orders."
        actions={
          <div className="flex flex-wrap gap-2">
            {canDispense && (
              <button
                onClick={() => setNewRxOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700"
              >
                <Plus className="h-4 w-4" /> New Prescription
              </button>
            )}
            {canManagePO && (
              <button
                onClick={() => setPoModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Truck className="h-4 w-4" /> New Purchase Order
              </button>
            )}
          </div>
        }
      />

      {!canDispense && readOnlyReason && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {readOnlyReason}
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button onClick={() => setFeedback(null)} className="ml-4 text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <ErpStatCard
          label="Pending Prescriptions"
          value={String(queueRx.length)}
          sub="Awaiting verification or dispensing"
          icon={<ClipboardList className="h-5 w-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Dispensed Prescriptions"
          value={String(prescriptions.filter((p) => p.status === 'dispensed').length)}
          sub="Completed dispensing records"
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="Expired Batches Blocked"
          value={String(expiryAlerts.expired.length)}
          sub={`${expiryAlerts.expiringSoon.length} expiring within 90 days`}
          icon={<ShieldAlert className="h-5 w-5" />}
          tone={expiryAlerts.expired.length > 0 ? 'rose' : 'navy'}
        />
        <ErpStatCard
          label="Purchase Orders"
          value={String(purchaseOrders.length)}
          sub={`${purchaseOrders.filter((p) => p.status !== 'received' && p.status !== 'cancelled').length} awaiting goods receipt`}
          icon={<Truck className="h-5 w-5" />}
          tone="sky"
        />
      </div>

      {/* Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'queue' as const, label: `Dispensing Queue (${queueRx.length})` },
            { id: 'patient_cards' as const, label: `Patient Cards (${patients.length})` },
            { id: 'history' as const, label: `Dispensed History (${historyRx.length})` },
            { id: 'purchase_orders' as const, label: `Purchase Orders (${purchaseOrders.length})` },
            { id: 'expiry_watch' as const, label: `Expiry & Stock Watch (${expiryAlerts.expired.length + expiryAlerts.expiringSoon.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                tab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Rx #, patient, doctor..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
      </div>

      {/* QUEUE / HISTORY */}
      {(tab === 'queue' || tab === 'history') && (
        <div className="space-y-4">
          {(tab === 'queue' ? queueRx : historyRx).length === 0 ? (
            <ErpEmptyState
              icon={<Pill className="h-8 w-8 text-slate-400" />}
              title={tab === 'queue' ? 'No pending prescriptions in queue' : 'No completed dispensing history yet'}
              description="Prescriptions written by doctors during consultation or entered at the pharmacy counter appear here automatically."
            />
          ) : (
            (tab === 'queue' ? queueRx : historyRx).map((rx) => (
              <div key={rx.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">{rx.prescriptionNumber}</span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                          rx.status === 'dispensed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : rx.status === 'partially_dispensed'
                            ? 'bg-amber-50 text-amber-700'
                            : rx.status === 'verified'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {rx.status.replace('_', ' ').toUpperCase()}
                      </span>
                      <span className="text-xs text-slate-500">{rx.department}</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {rx.patientName} <span className="font-normal text-slate-500">({rx.patientNumber})</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      Prescribed by: {rx.prescribedByName} • Total: {formatMoney(rx.totalAmount, cur)}
                      {rx.dispensedByName ? ` • Dispensed by: ${rx.dispensedByName}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {patientMap.get(rx.patientId) && (
                      <button
                        type="button"
                        onClick={() => {
                          const found = patientMap.get(rx.patientId);
                          if (found) setCardPatient(found);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#132B67] hover:bg-slate-100"
                      >
                        <CreditCard className="h-3.5 w-3.5" /> Patient Card
                      </button>
                    )}
                    {tab === 'queue' && canDispense && (
                      <>
                        {rx.status === 'pending' && (
                          <button
                            disabled={busy}
                            onClick={() => handleVerifyRx(rx)}
                            className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                          >
                            Verify Rx
                          </button>
                        )}
                        <button
                          disabled={busy}
                          onClick={() => {
                            setModifyRx(rx);
                            setModifyItems(rx.items.map((i) => ({ ...i })));
                            setModifyReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Modify (Audited)
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => openDispenseModal(rx)}
                          className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                        >
                          <PackageCheck className="h-3.5 w-3.5" /> Dispense Medicines
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-1.5 pr-3">Medicine</th>
                        <th className="py-1.5 pr-3">Dosage / Regimen</th>
                        <th className="py-1.5 pr-3">Prescribed</th>
                        <th className="py-1.5 pr-3">Dispensed</th>
                        <th className="py-1.5 pr-3">Stock & Expiry Safety</th>
                        <th className="py-1.5 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rx.items.map((item, idx) => {
                        const prod = item.productId ? productMap.get(item.productId) : undefined;
                        const remaining = Math.max(0, item.quantityPrescribed - item.quantityDispensed);
                        const safety = prod ? checkMedicineDispenseSafety(prod, Math.max(1, remaining)) : null;
                        return (
                          <tr key={idx}>
                            <td className="py-2 pr-3 font-medium text-slate-900">
                              {item.medicineName}
                              {item.batchNumber && (
                                <span className="ml-1.5 text-[11px] text-slate-500">Batch: {item.batchNumber}</span>
                              )}
                            </td>
                            <td className="py-2 pr-3 text-slate-600">
                              {item.dosage} • {item.frequency} • {item.duration}
                              {item.instructions ? ` (${item.instructions})` : ''}
                            </td>
                            <td className="py-2 pr-3 font-semibold">{item.quantityPrescribed}</td>
                            <td className="py-2 pr-3 font-semibold text-emerald-700">{item.quantityDispensed}</td>
                            <td className="py-2 pr-3">
                              {!prod ? (
                                <span className="text-slate-400">Manual / Non-stock item</span>
                              ) : !safety?.allowed ? (
                                <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                                  <AlertTriangle className="h-3 w-3" /> {safety?.reason}
                                </span>
                              ) : (
                                <span className="text-emerald-700">
                                  In stock: {prod.stockQuantity} {prod.expiryDate ? `• Exp: ${prod.expiryDate}` : ''}
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-right font-semibold">
                              {formatMoney(item.quantityPrescribed * item.unitPrice, cur)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {rx.modifications && rx.modifications.length > 0 && (
                  <div className="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
                    <p className="font-semibold">Audited Pharmacist Modifications ({rx.modifications.length}):</p>
                    {rx.modifications.map((m, i) => (
                      <p key={i} className="mt-0.5">
                        • {m.modifiedAtIso.slice(0, 16).replace('T', ' ')} by {m.modifiedByName}: <strong>{m.reason}</strong> ({m.summary})
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* PATIENT CARDS (DISPENSARY BANK-STYLE CARDS) */}
      {tab === 'patient_cards' && (
        <div className="space-y-4">
          {filteredPatients.length === 0 ? (
            <ErpEmptyState
              icon={<CreditCard className="h-8 w-8 text-slate-400" />}
              title="No matching patient cards found"
              description="Registered dispensary and clinic patients automatically receive a digital bank-style patient card with QR and barcode identification."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredPatients.map((p) => (
                <BankStylePatientCard
                  key={p.id}
                  patient={p}
                  tenant={tenant}
                  onClick={() => setCardPatient(p)}
                  actions={
                    <>
                      <button
                        type="button"
                        onClick={() => setCardPatient(p)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#132B67] hover:bg-[#0F2557] text-white text-[11px] font-semibold transition-colors"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        View / Print Card
                      </button>
                      {canDispense && (
                        <button
                          type="button"
                          onClick={() => {
                            setRxPatientId(p.id);
                            setNewRxOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          New Rx
                        </button>
                      )}
                    </>
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* PURCHASE ORDERS */}
      {tab === 'purchase_orders' && (
        <div className="space-y-4">
          {purchaseOrders.length === 0 ? (
            <ErpEmptyState
              icon={<Truck className="h-8 w-8 text-slate-400" />}
              title="No pharmacy purchase orders yet"
              description="Create purchase orders for medicine suppliers and record goods received with batch numbers and expiry dates."
            />
          ) : (
            purchaseOrders.map((po) => (
              <div key={po.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">{po.poNumber}</span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                          po.status === 'received'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {po.status.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900">{po.supplierName}</p>
                    <p className="text-xs text-slate-500">
                      Ordered: {po.orderDate} • Expected: {po.expectedDate || '—'} • Total: {formatMoney(po.totalAmount, cur)}
                    </p>
                  </div>
                  {canManagePO && po.status !== 'received' && po.status !== 'cancelled' && (
                    <button
                      disabled={busy}
                      onClick={() => handleReceivePO(po)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <PackageCheck className="h-4 w-4" /> Mark Goods Received & Update Stock
                    </button>
                  )}
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-1.5 pr-3">Medicine</th>
                        <th className="py-1.5 pr-3">Batch #</th>
                        <th className="py-1.5 pr-3">Expiry</th>
                        <th className="py-1.5 pr-3">Ordered / Received</th>
                        <th className="py-1.5 text-right">Line Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {po.items.map((it, i) => (
                        <tr key={i}>
                          <td className="py-2 pr-3 font-medium text-slate-900">{it.productName}</td>
                          <td className="py-2 pr-3 font-mono">{it.batchNumber || '—'}</td>
                          <td className="py-2 pr-3">{it.expiryDate || '—'}</td>
                          <td className="py-2 pr-3">
                            {it.qtyOrdered} / <span className="font-semibold text-emerald-700">{it.qtyReceived}</span>
                          </td>
                          <td className="py-2 text-right font-semibold">{formatMoney(it.totalCost, cur)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* EXPIRY & STOCK WATCH */}
      {tab === 'expiry_watch' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-rose-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-rose-700">
              <ShieldAlert className="h-4 w-4" /> Expired Batches — Strictly Blocked From Dispensing ({expiryAlerts.expired.length})
            </h3>
            {expiryAlerts.expired.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No expired batches detected in active inventory.</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 text-xs">
                {expiryAlerts.expired.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2">
                    <div>
                      <p className="font-semibold text-slate-900">{p.name}</p>
                      <p className="text-slate-500">
                        SKU: {p.sku} • Batch: {p.batchNumber || 'N/A'} • Stock: {p.stockQuantity}
                      </p>
                    </div>
                    <span className="rounded bg-rose-100 px-2 py-0.5 font-semibold text-rose-800">
                      Expired {p.expiryDate}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-amber-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-amber-800">
              <AlertTriangle className="h-4 w-4" /> Expiring Within 90 Days ({expiryAlerts.expiringSoon.length})
            </h3>
            {expiryAlerts.expiringSoon.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No medicines expiring within the next 90 days.</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 text-xs">
                {expiryAlerts.expiringSoon.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2">
                    <div>
                      <p className="font-semibold text-slate-900">{p.name}</p>
                      <p className="text-slate-500">
                        Batch: {p.batchNumber || 'N/A'} • Stock: {p.stockQuantity}
                      </p>
                    </div>
                    <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                      Exp {p.expiryDate}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DISPENSE MODAL */}
      {dispenseRx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Dispense Prescription {dispenseRx.prescriptionNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  Patient: {dispenseRx.patientName} ({dispenseRx.patientNumber}) — Expired & zero-stock batches are strictly blocked.
                </p>
              </div>
              <button onClick={() => setDispenseRx(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {dispenseRx.items.map((item, idx) => {
                const remaining = Math.max(0, item.quantityPrescribed - item.quantityDispensed);
                const prod = item.productId ? productMap.get(item.productId) : undefined;
                const qtyVal = dispenseQtyMap[idx] ?? 0;
                const safety = prod && qtyVal > 0 ? checkMedicineDispenseSafety(prod, qtyVal) : null;
                return (
                  <div key={idx} className="rounded-xl border border-slate-200 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{item.medicineName}</p>
                        <p className="text-xs text-slate-500">
                          Remaining to dispense: <strong>{remaining}</strong> of {item.quantityPrescribed}
                          {prod ? ` • Available stock: ${prod.stockQuantity} • Exp: ${prod.expiryDate || 'N/A'}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-medium text-slate-600">Dispense Now:</label>
                        <input
                          type="number"
                          min={0}
                          max={remaining}
                          value={qtyVal}
                          onChange={(e) =>
                            setDispenseQtyMap((prev) => ({
                              ...prev,
                              [idx]: Math.max(0, Math.min(remaining, Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-semibold"
                        />
                      </div>
                    </div>
                    {safety && !safety.allowed && (
                      <p className="mt-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">
                        BLOCKED: {safety.reason}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setDispenseRx(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                disabled={busy}
                onClick={handleConfirmDispense}
                className="rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
              >
                {busy ? 'Dispensing...' : 'Confirm & Deduct Stock'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AUDITED MODIFY PRESCRIPTION MODAL */}
      {modifyRx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveModifiedRx}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                Audited Prescription Modification — {modifyRx.prescriptionNumber}
              </h3>
              <button type="button" onClick={() => setModifyRx(null)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {modifyItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-3">
                  <input
                    value={it.medicineName}
                    onChange={(e) => {
                      const next = [...modifyItems];
                      next[idx] = { ...next[idx], medicineName: e.target.value };
                      setModifyItems(next);
                    }}
                    placeholder="Medicine name"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                  <input
                    value={it.dosage}
                    onChange={(e) => {
                      const next = [...modifyItems];
                      next[idx] = { ...next[idx], dosage: e.target.value };
                      setModifyItems(next);
                    }}
                    placeholder="Dosage"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                  <input
                    type="number"
                    min={1}
                    value={it.quantityPrescribed}
                    onChange={(e) => {
                      const next = [...modifyItems];
                      next[idx] = { ...next[idx], quantityPrescribed: Math.max(1, Number(e.target.value) || 1) };
                      setModifyItems(next);
                    }}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
              ))}
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Mandatory Clinical / Pharmacist Modification Reason *
                </label>
                <textarea
                  required
                  rows={2}
                  value={modifyReason}
                  onChange={(e) => setModifyReason(e.target.value)}
                  placeholder="e.g. Generic therapeutic substitution approved after consulting prescriber..."
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setModifyRx(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">
                Cancel
              </button>
              <button disabled={busy} type="submit" className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white">
                {busy ? 'Saving...' : 'Save Audited Modification'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW PRESCRIPTION MODAL */}
      {newRxOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreateRx} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Create Pharmacy Prescription</h3>
              <button type="button" onClick={() => setNewRxOpen(false)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Patient *</label>
                <select
                  required
                  value={rxPatientId}
                  onChange={(e) => setRxPatientId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Select registered patient...</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.patientNumber} — {p.fullName} ({p.phone})
                    </option>
                  ))}
                </select>
              </div>
              {rxItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-4">
                  <select
                    value={it.productId}
                    onChange={(e) => {
                      const prod = productMap.get(e.target.value);
                      const next = [...rxItems];
                      next[idx] = {
                        ...next[idx],
                        productId: e.target.value,
                        medicineName: prod ? prod.name : next[idx].medicineName,
                        unitPrice: prod ? prod.sellingPrice : next[idx].unitPrice,
                        batchNumber: prod?.batchNumber || '',
                        expiryDate: prod?.expiryDate || '',
                      };
                      setRxItems(next);
                    }}
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm sm:col-span-2"
                  >
                    <option value="">Select medicine from stock...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Stock: {p.stockQuantity}{p.expiryDate ? `, Exp: ${p.expiryDate}` : ''})
                      </option>
                    ))}
                  </select>
                  <input
                    value={it.dosage}
                    onChange={(e) => {
                      const next = [...rxItems];
                      next[idx] = { ...next[idx], dosage: e.target.value };
                      setRxItems(next);
                    }}
                    placeholder="Dosage (e.g. 500mg TDS)"
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                  />
                  <input
                    type="number"
                    min={1}
                    value={it.quantityPrescribed}
                    onChange={(e) => {
                      const next = [...rxItems];
                      next[idx] = { ...next[idx], quantityPrescribed: Math.max(1, Number(e.target.value) || 1) };
                      setRxItems(next);
                    }}
                    placeholder="Qty"
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setRxItems((prev) => [
                    ...prev,
                    {
                      productId: '',
                      medicineName: '',
                      dosage: '1 tab',
                      frequency: 'BD',
                      duration: '5 days',
                      instructions: 'After meals',
                      quantityPrescribed: 1,
                      quantityDispensed: 0,
                      unitPrice: 0,
                    },
                  ])
                }
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                + Add another medicine line
              </button>
              <textarea
                rows={2}
                value={rxNotes}
                onChange={(e) => setRxNotes(e.target.value)}
                placeholder="Clinical / counselling notes (optional)"
                className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setNewRxOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">
                Cancel
              </button>
              <button disabled={busy} type="submit" className="rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white">
                {busy ? 'Creating...' : 'Create Prescription'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW PURCHASE ORDER MODAL */}
      {poModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreatePO} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">New Pharmacy Purchase Order</h3>
              <button type="button" onClick={() => setPoModalOpen(false)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Supplier *</label>
                  <select
                    value={poSupplierId}
                    onChange={(e) => {
                      const s = suppliers.find((x) => x.id === e.target.value);
                      setPoSupplierId(e.target.value);
                      if (s) setPoSupplierName(s.name);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Select saved supplier or type below...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <input
                    required
                    value={poSupplierName}
                    onChange={(e) => setPoSupplierName(e.target.value)}
                    placeholder="Supplier name"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Expected Delivery Date</label>
                  <input
                    type="date"
                    value={poExpectedDate}
                    onChange={(e) => setPoExpectedDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              {poItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-5">
                  <select
                    value={it.productId}
                    onChange={(e) => {
                      const prod = productMap.get(e.target.value);
                      const next = [...poItems];
                      next[idx] = {
                        ...next[idx],
                        productId: e.target.value,
                        productName: prod ? prod.name : next[idx].productName,
                      };
                      setPoItems(next);
                    }}
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                  >
                    <option value="">Select medicine...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <input
                    value={it.batchNumber}
                    onChange={(e) => {
                      const next = [...poItems];
                      next[idx] = { ...next[idx], batchNumber: e.target.value };
                      setPoItems(next);
                    }}
                    placeholder="Batch #"
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    type="date"
                    value={it.expiryDate}
                    onChange={(e) => {
                      const next = [...poItems];
                      next[idx] = { ...next[idx], expiryDate: e.target.value };
                      setPoItems(next);
                    }}
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    value={it.qtyOrdered}
                    onChange={(e) => {
                      const next = [...poItems];
                      const q = Math.max(1, Number(e.target.value) || 1);
                      next[idx] = { ...next[idx], qtyOrdered: q, totalCost: q * next[idx].unitCost };
                      setPoItems(next);
                    }}
                    placeholder="Qty"
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
              ))}
              <textarea
                rows={2}
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPoModalOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">
                Cancel
              </button>
              <button disabled={busy} type="submit" className="rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white">
                {busy ? 'Saving...' : 'Create Purchase Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PREMIUM BANK-STYLE PATIENT CARD MODAL */}
      {cardPatient && (
        <PatientCardModal
          patient={cardPatient}
          tenant={tenant}
          onClose={() => setCardPatient(null)}
        />
      )}
    </div>
  );
};
