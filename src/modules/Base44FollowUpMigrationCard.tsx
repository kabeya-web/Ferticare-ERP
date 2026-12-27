import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  createDosageFollowUp,
  createFollowUp,
  createMessageTemplate,
  listDosageFollowUps,
  listMessageTemplates,
  writeAuditLog,
} from '../lib/firestoreService';
import { computeDosageMilestones } from '../lib/followUpEngine';
import { normalizeTanzanianPhone, todayIsoDate } from '../lib/format';
import type {
  Customer,
  FollowUpItem,
  FollowUpStatus,
  MessageTemplateCategory,
  Tenant,
} from '../types/erp';

interface Base44FollowUpMigrationCardProps {
  tenant: Tenant;
  customers: Customer[];
  followUps: FollowUpItem[];
  canWrite: boolean;
  onRefresh: () => Promise<void>;
}

interface ParsedCandidate {
  kind: 'dosage' | 'follow_up' | 'template' | 'unmappable';
  rawIndex: number;
  summary: string;
  reason?: string;
  data?: Record<string, unknown>;
}

interface MigrationSummary {
  beforeFollowUps: number;
  beforeDosage: number;
  beforeTemplates: number;
  importedFollowUps: number;
  importedDosage: number;
  importedTemplates: number;
  skippedDuplicates: number;
  unmappableRows: Array<{ row: number; reason: string; preview: string }>;
}

function pickStr(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    for (const actual of Object.keys(obj)) {
      if (actual.toLowerCase().replace(/[^a-z0-9]/g, '') === k.toLowerCase().replace(/[^a-z0-9]/g, '')) {
        const val = obj[actual];
        if (val !== undefined && val !== null && String(val).trim()) {
          return String(val).trim();
        }
      }
    }
  }
  return '';
}

function normalizeIsoDate(raw: string): string {
  if (!raw) return todayIsoDate();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return todayIsoDate();
}

export const Base44FollowUpMigrationCard: React.FC<Base44FollowUpMigrationCardProps> = ({
  tenant,
  customers,
  followUps,
  canWrite,
  onRefresh,
}) => {
  const [rawText, setRawText] = useState('');
  const [candidates, setCandidates] = useState<ParsedCandidate[]>([]);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<MigrationSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const classifyRecords = (rows: Array<Record<string, unknown>>) => {
    const parsed: ParsedCandidate[] = rows.map((row, idx) => {
      const body = pickStr(row, ['body', 'templatebody', 'messagebody', 'template_text', 'content']);
      const tplName = pickStr(row, ['templatename', 'title', 'name']);
      const isTemplate = Boolean(body && (tplName || pickStr(row, ['category', 'templatecategory'])));

      const patientName = pickStr(row, [
        'patientname',
        'customername',
        'fullname',
        'clientname',
        'name',
      ]);
      const phone = pickStr(row, ['phone', 'customerphone', 'whatsapp', 'mobile', 'tel']);
      const dosageProduct = pickStr(row, ['productname', 'dosage', 'dosagename', 'medicine', 'product']);
      const dosageDate = pickStr(row, ['dosagedate', 'startdate', 'datereceived']);
      const dueDate = pickStr(row, ['duedate', 'followupdate', 'scheduleddate', 'date']);
      const reason = pickStr(row, ['reason', 'notes', 'note', 'comment', 'description']);
      const statusRaw = pickStr(row, ['status']).toLowerCase();
      const staff = pickStr(row, ['responsiblestaff', 'staff', 'assignedto', 'createdby']);

      if (isTemplate && !phone && !dosageProduct) {
        return {
          kind: 'template',
          rawIndex: idx + 1,
          summary: `Template: ${tplName || `Base44 Template #${idx + 1}`}`,
          data: {
            name: tplName || `Base44 Template #${idx + 1}`,
            category: (pickStr(row, ['category', 'templatecategory']).toLowerCase() || 'general') as MessageTemplateCategory,
            body,
          },
        };
      }

      if (patientName && dosageProduct && (dosageDate || dueDate)) {
        return {
          kind: 'dosage',
          rawIndex: idx + 1,
          summary: `Dosage Follow-Up: ${patientName} (${dosageProduct})`,
          data: {
            patientName,
            phone,
            productName: dosageProduct,
            dosageDate: normalizeIsoDate(dosageDate || dueDate),
            notes: reason,
            responsibleStaff: staff || 'Base44 Migrated',
          },
        };
      }

      if (patientName && (dueDate || reason || phone)) {
        const mappedStatus: FollowUpStatus =
          statusRaw.includes('done') || statusRaw.includes('complete')
            ? 'completed'
            : statusRaw.includes('contact')
              ? 'contacted'
              : statusRaw.includes('interest')
                ? 'interested'
                : 'upcoming';
        return {
          kind: 'follow_up',
          rawIndex: idx + 1,
          summary: `Care Follow-Up: ${patientName} (Due ${normalizeIsoDate(dueDate)})`,
          data: {
            customerName: patientName,
            customerPhone: phone,
            dueDate: normalizeIsoDate(dueDate),
            reason: reason || 'Migrated Base44 Follow-Up',
            status: mappedStatus,
          },
        };
      }

      return {
        kind: 'unmappable',
        rawIndex: idx + 1,
        summary: JSON.stringify(row).slice(0, 120),
        reason: 'Missing required patient/customer name or template body fields',
      };
    });

    setCandidates(parsed);
    setReport(null);
    setErrorMsg(null);
  };

  const handleFileUpload = async (file: File) => {
    setErrorMsg(null);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        const text = await file.text();
        setRawText(text);
        const parsed = JSON.parse(text);
        const rows = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed.followUps) || Array.isArray(parsed.templates)
            ? [...(parsed.followUps || []), ...(parsed.dosageFollowUps || []), ...(parsed.templates || [])]
            : [parsed];
        classifyRecords(rows as Array<Record<string, unknown>>);
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const first = wb.SheetNames[0];
        if (!first) throw new Error('Uploaded workbook has no sheets.');
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[first], {
          defval: '',
        });
        classifyRecords(rows);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse uploaded Base44 file.');
    }
  };

  const handleParsePastedJson = () => {
    setErrorMsg(null);
    try {
      const parsed = JSON.parse(rawText);
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.followUps) || Array.isArray(parsed.templates) || Array.isArray(parsed.dosageFollowUps)
          ? [
              ...(parsed.followUps || []),
              ...(parsed.dosageFollowUps || []),
              ...(parsed.templates || []),
            ]
          : [parsed];
      classifyRecords(rows as Array<Record<string, unknown>>);
    } catch {
      setErrorMsg('Invalid JSON payload. Paste a valid JSON array/object or upload a CSV/XLSX file.');
    }
  };

  const handleRunMigration = async () => {
    if (!canWrite || candidates.length === 0) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const [existingDosage, existingTemplates] = await Promise.all([
        listDosageFollowUps(tenant.id),
        listMessageTemplates(tenant.id),
      ]);

      const beforeFollowUps = followUps.length;
      const beforeDosage = existingDosage.length;
      const beforeTemplates = existingTemplates.length;

      const fuKeys = new Set(
        followUps.map(
          (f) => `${f.customerName.trim().toLowerCase()}|${normalizeTanzanianPhone(f.customerPhone)}|${f.dueDate}`
        )
      );
      const dosageKeys = new Set(
        existingDosage.map(
          (d) =>
            `${d.patientName.trim().toLowerCase()}|${d.productName.trim().toLowerCase()}|${d.dosageDate}`
        )
      );
      const tplKeys = new Set(existingTemplates.map((t) => t.name.trim().toLowerCase()));

      let importedFollowUps = 0;
      let importedDosage = 0;
      let importedTemplates = 0;
      let skippedDuplicates = 0;
      const unmappableRows: Array<{ row: number; reason: string; preview: string }> = [];

      for (const c of candidates) {
        if (c.kind === 'unmappable' || !c.data) {
          unmappableRows.push({
            row: c.rawIndex,
            reason: c.reason || 'Unmappable record',
            preview: c.summary,
          });
          continue;
        }

        if (c.kind === 'template') {
          const name = String(c.data.name || '').trim();
          const key = name.toLowerCase();
          if (tplKeys.has(key)) {
            skippedDuplicates += 1;
            continue;
          }
          tplKeys.add(key);
          await createMessageTemplate(tenant.id, {
            name,
            category: (c.data.category as MessageTemplateCategory) || 'general',
            body: String(c.data.body || ''),
            isActive: true,
          });
          importedTemplates += 1;
        } else if (c.kind === 'dosage') {
          const patientName = String(c.data.patientName || '').trim();
          const phone = String(c.data.phone || '').trim();
          const productName = String(c.data.productName || '').trim();
          const dosageDate = String(c.data.dosageDate || todayIsoDate());
          const key = `${patientName.toLowerCase()}|${productName.toLowerCase()}|${dosageDate}`;
          if (dosageKeys.has(key)) {
            skippedDuplicates += 1;
            continue;
          }
          dosageKeys.add(key);
          const matchedCust = customers.find(
            (x) =>
              x.fullName.trim().toLowerCase() === patientName.toLowerCase() ||
              (phone && normalizeTanzanianPhone(x.phone) === normalizeTanzanianPhone(phone))
          );
          await createDosageFollowUp(tenant.id, tenant.name, {
            customerId: matchedCust?.id || '',
            patientName,
            phone: phone || matchedCust?.phone || '',
            productId: '',
            productName,
            dosageDate,
            notes: String(c.data.notes || 'Migrated from Base44'),
            responsibleStaffName: String(c.data.responsibleStaff || 'Base44 Migrated'),
            preferredChannel: 'whatsapp',
            consentGiven: matchedCust ? !matchedCust.optOutMarketing : true,
            lang: 'sw',
          });
          importedDosage += 1;
        } else if (c.kind === 'follow_up') {
          const customerName = String(c.data.customerName || '').trim();
          const customerPhone = String(c.data.customerPhone || '').trim();
          const dueDate = String(c.data.dueDate || todayIsoDate());
          const key = `${customerName.toLowerCase()}|${normalizeTanzanianPhone(customerPhone)}|${dueDate}`;
          if (fuKeys.has(key)) {
            skippedDuplicates += 1;
            continue;
          }
          fuKeys.add(key);
          const matchedCust = customers.find(
            (x) =>
              x.fullName.trim().toLowerCase() === customerName.toLowerCase() ||
              (customerPhone &&
                normalizeTanzanianPhone(x.phone) === normalizeTanzanianPhone(customerPhone))
          );
          await createFollowUp(tenant.id, {
            customerId: matchedCust?.id || '',
            customerName,
            customerPhone: customerPhone || matchedCust?.phone || '',
            dueDate,
            reason: String(c.data.reason || 'Migrated from Base44'),
            status: (c.data.status as FollowUpStatus) || 'upcoming',
            recommendedAction: 'Migrated Base44 Follow-Up',
          });
          importedFollowUps += 1;
        }
      }

      await writeAuditLog(
        tenant.id,
        'migration.base44_followups',
        'migration',
        `base44_${Date.now()}`,
        `Migrated from Base44: ${importedDosage} dosage follow-ups, ${importedFollowUps} care follow-ups, ${importedTemplates} templates (${skippedDuplicates} duplicates skipped, ${unmappableRows.length} unmappable)`
      );

      setReport({
        beforeFollowUps,
        beforeDosage,
        beforeTemplates,
        importedFollowUps,
        importedDosage,
        importedTemplates,
        skippedDuplicates,
        unmappableRows,
      });
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Migration failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#132B67] dark:text-sky-300" />
            Base44 Follow-Ups &amp; Message Templates Safe Migration
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Upload a Base44 export (.xlsx, .csv, or .json) or paste JSON below. Existing records are strictly preserved, duplicates are skipped, unmappable rows are flagged, and an audit log is recorded.
          </p>
        </div>
        <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] text-white cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          Upload CSV / Excel / JSON
          <input
            type="file"
            accept=".xlsx,.xls,.csv,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      <div className="space-y-2">
        <textarea
          rows={3}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder='Or paste Base44 JSON export (e.g. [{"patientName":"Amina","phone":"0712...","productName":"CoQ10","dosageDate":"2026-10-01"}, {"name":"Refill","category":"patient_follow_up","body":"Habari {customer_name}..."}])'
          className="w-full px-3.5 py-2.5 text-xs font-mono-num border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 rounded-xl"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!rawText.trim()}
            onClick={handleParsePastedJson}
            className="px-3.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            Preview &amp; Validate JSON
          </button>
          {candidates.length > 0 && canWrite && (
            <button
              type="button"
              disabled={running}
              onClick={handleRunMigration}
              className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 rounded-xl"
            >
              {running ? 'Migrating...' : `Import Valid Records (${candidates.filter((c) => c.kind !== 'unmappable').length})`}
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {candidates.length > 0 && !report && (
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
          <div className="font-bold text-slate-900 dark:text-white">
            Preview Summary ({candidates.length} rows scanned):
          </div>
          <div className="flex flex-wrap gap-3 font-mono-num">
            <span>Dosage plans: <strong>{candidates.filter((c) => c.kind === 'dosage').length}</strong></span>
            <span>Care follow-ups: <strong>{candidates.filter((c) => c.kind === 'follow_up').length}</strong></span>
            <span>Templates: <strong>{candidates.filter((c) => c.kind === 'template').length}</strong></span>
            <span className="text-amber-700 dark:text-amber-300">
              Unmappable (flagged): <strong>{candidates.filter((c) => c.kind === 'unmappable').length}</strong>
            </span>
          </div>
        </div>
      )}

      {report && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2">
          <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            Base44 Migration Complete (Before → After Counts)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono-num">
            <div>
              Dosage Plans: {report.beforeDosage} → <strong>{report.beforeDosage + report.importedDosage}</strong> (+{report.importedDosage})
            </div>
            <div>
              Care Follow-Ups: {report.beforeFollowUps} → <strong>{report.beforeFollowUps + report.importedFollowUps}</strong> (+{report.importedFollowUps})
            </div>
            <div>
              Templates: {report.beforeTemplates} → <strong>{report.beforeTemplates + report.importedTemplates}</strong> (+{report.importedTemplates})
            </div>
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300">
            Duplicates skipped: <strong>{report.skippedDuplicates}</strong> · Unmappable rows flagged: <strong>{report.unmappableRows.length}</strong>
          </div>
          {report.unmappableRows.length > 0 && (
            <div className="mt-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-1 max-h-32 overflow-y-auto">
              <div className="font-bold text-amber-900 dark:text-amber-200">Flagged Unmappable Rows:</div>
              {report.unmappableRows.map((u) => (
                <div key={u.row} className="text-[11px] font-mono-num text-amber-800 dark:text-amber-300">
                  Row #{u.row}: {u.reason} — {u.preview}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
