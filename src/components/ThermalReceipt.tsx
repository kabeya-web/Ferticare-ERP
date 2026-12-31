import React from 'react';
import { formatMoney, isSafeMediaUrl } from '../lib/format';
import { NON_TRA_RECEIPT_DISCLAIMER_EN } from '../lib/vatEngine';

export interface ThermalReceiptItem {
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface ThermalReceiptData {
  receiptNumber: string;
  documentTitle?: string;
  dateTime: string;
  businessName: string;
  businessTagline?: string;
  businessPhone?: string;
  businessAddress?: string;
  businessEmail?: string;
  businessLogoUrl?: string;
  currency: string;
  customerName: string;
  customerPhone?: string;
  customerAddress?: string;
  cashierName?: string;
  paymentMethod?: string;
  items: ThermalReceiptItem[];
  itemsDescription?: string;
  subtotal: number;
  discount?: number;
  vatEnabled?: boolean;
  vatMode?: string;
  vatRate?: number;
  vatAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  notes?: string;
  footerMessage?: string;
  transactionId?: string;
  originalReceiptNumber?: string;
  receiptVersion?: number;
  versionStatus?: 'current' | 'superseded';
  editedByName?: string;
  editedAtIso?: string;
  editReason?: string;
  approvalStatus?: 'pending_approval' | 'approved' | 'rejected' | 'cancelled';
  approvedByName?: string;
  rejectionReason?: string;
  refundAmount?: number;
}

interface ThermalReceiptProps {
  data: ThermalReceiptData;
  paperWidth?: '80mm' | '58mm';
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

const PAYMENT_METHOD_DISPLAY: Record<string, string> = {
  cash: 'CASH',
  mobile_money: 'MOBILE MONEY',
  bank_transfer: 'BANK TRANSFER',
  card: 'CARD',
  credit: 'CREDIT',
  insurance: 'INSURANCE',
  other: 'OTHER',
};

/**
 * Prints the rendered thermal receipt directly via a hidden iframe (no window.open popup).
 * Configured with exact 80mm or 58mm thermal roll width and dynamic auto height.
 */
export function printThermalReceiptElement(
  element: HTMLElement | null,
  paperWidth: '80mm' | '58mm' = '80mm',
  title = 'Thermal Receipt'
): void {
  if (!element) {
    window.print();
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    window.print();
    return;
  }

  const widthCss = paperWidth === '58mm' ? '56mm' : '78mm';
  const fontSize = paperWidth === '58mm' ? '9.5px' : '11px';

  doc.open();
  doc.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${title.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</title>
  <style>
    @page {
      size: ${paperWidth} auto;
      margin: 0;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'JetBrains Mono', 'Courier New', Courier, monospace;
      font-size: ${fontSize};
      line-height: 1.35;
      width: ${widthCss};
    }
    .thermal-sheet {
      width: ${widthCss};
      padding: 2.5mm 2mm 4mm 2mm;
      background: #ffffff;
      color: #000000;
    }
    .t-center { text-align: center; }
    .t-right { text-align: right; }
    .t-bold { font-weight: 700; }
    .t-upper { text-transform: uppercase; }
    .t-sep { border-top: 1px dashed #000; margin: 5px 0; }
    .t-sep-double { border-top: 1.5px double #000; margin: 6px 0; }
    .t-row { display: flex; justify-content: space-between; gap: 6px; }
    .t-item { margin-bottom: 4px; }
    .t-small { font-size: 0.88em; }
    .t-tiny { font-size: 0.8em; }
    img { max-width: 34px; max-height: 34px; object-fit: contain; display: block; margin: 0 auto 4px auto; }
  </style>
</head>
<body>
  <div class="thermal-sheet">${element.innerHTML}</div>
</body>
</html>`);
  doc.close();

  const win = iframe.contentWindow;
  if (!win) {
    document.body.removeChild(iframe);
    return;
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 300);
  };

  win.onafterprint = cleanup;
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(cleanup, 1200);
    }
  }, 150);
}

/**
 * Standardized EFD-style Thermal Receipt (80mm / 58mm) shared across ALL business types:
 * Pharmacy, Supplements, POS, Sales, Final Receipts, Customer Portal, and Settings preview.
 * Strictly customer-safe: NEVER includes buying costs or profit.
 * Includes explicit non-TRA disclaimer (never falsely claims official TRA EFD certification).
 */
export const ThermalReceipt: React.FC<ThermalReceiptProps> = ({
  data,
  paperWidth = '80mm',
  containerRef,
}) => {
  const cur = data.currency || 'TZS';
  const methodLabel =
    PAYMENT_METHOD_DISPLAY[(data.paymentMethod || 'cash').toLowerCase()] ||
    (data.paymentMethod || 'CASH').toUpperCase();
  const changeAmount = Math.max(0, (data.amountPaid || 0) - (data.totalAmount || 0));
  const isNarrow = paperWidth === '58mm';

  return (
    <div
      ref={containerRef}
      className={`print-document mx-auto bg-white text-slate-950 font-mono border border-slate-300 shadow-xs ${
        isNarrow
          ? 'print-thermal-58 w-[224px] p-3 text-[10px]'
          : 'print-thermal-80 w-[304px] p-4 text-[11px]'
      } leading-[1.35] select-text`}
    >
      {/* Business Header */}
      <div className="t-center text-center space-y-0.5">
        {data.businessLogoUrl && isSafeMediaUrl(data.businessLogoUrl) && (
          <img
            src={data.businessLogoUrl}
            alt="Business logo"
            className="w-9 h-9 object-contain mx-auto mb-1 rounded"
          />
        )}
        <div className="t-bold t-upper font-extrabold text-[13px] tracking-tight uppercase">
          {data.businessName || 'BUSINESS NAME'}
        </div>
        {data.businessTagline && (
          <div className="t-small text-[10px] text-slate-700">{data.businessTagline}</div>
        )}
        {data.businessAddress && (
          <div className="t-small text-[10px] text-slate-700">{data.businessAddress}</div>
        )}
        {data.businessPhone && (
          <div className="t-small text-[10px] text-slate-700">TEL: {data.businessPhone}</div>
        )}
        {data.businessEmail && (
          <div className="t-tiny text-[9px] text-slate-600">{data.businessEmail}</div>
        )}
      </div>

      <div className="t-sep-double border-t-2 border-double border-slate-900 my-2" />

      <div className="t-center t-bold t-upper text-center font-bold tracking-wider uppercase text-[11px]">
        ***{' '}
        {data.documentTitle ||
          (data.approvalStatus === 'pending_approval'
            ? 'PROVISIONAL RECEIPT (PENDING APPROVAL)'
            : data.approvalStatus === 'rejected'
              ? 'REJECTED SALE RECORD'
              : data.approvalStatus === 'cancelled'
                ? 'CANCELLED SALE RECORD'
                : 'SALES RECEIPT')}{' '}
        ***
      </div>

      {data.approvalStatus && (
        <div
          className={`t-center t-bold t-upper text-center font-extrabold uppercase text-[10px] py-1 px-1.5 mt-1.5 border ${
            data.approvalStatus === 'approved'
              ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
              : data.approvalStatus === 'pending_approval'
                ? 'border-amber-700 bg-amber-50 text-amber-900'
                : 'border-rose-700 bg-rose-50 text-rose-900'
          }`}
        >
          {data.approvalStatus === 'pending_approval'
            ? 'STATUS: PENDING APPROVAL (NOT CONFIRMED)'
            : data.approvalStatus === 'approved'
              ? 'STATUS: APPROVED / CONFIRMED'
              : data.approvalStatus === 'rejected'
                ? 'STATUS: REJECTED — NOT VALID'
                : 'STATUS: CANCELLED — VOID'}
        </div>
      )}

      {data.versionStatus === 'superseded' && (
        <div className="t-center t-bold t-upper text-center font-extrabold uppercase text-[10px] py-1 px-1.5 mt-1.5 border border-amber-700 bg-amber-50 text-amber-900">
          SUPERSEDED RECEIPT — REPLACED BY NEWER REVISION
        </div>
      )}

      {data.receiptVersion && data.receiptVersion > 1 && data.versionStatus !== 'superseded' && (
        <div className="t-center t-bold t-upper text-center font-bold uppercase text-[9.5px] py-0.5 px-1.5 mt-1 border border-slate-700 bg-slate-100 text-slate-900">
          REVISED RECEIPT — REV #{data.receiptVersion} (CURRENT)
        </div>
      )}

      <div className="t-sep border-t border-dashed border-slate-500 my-2" />

      {/* Receipt Metadata */}
      <div className="space-y-0.5 text-[10px]">
        <div className="t-row flex justify-between gap-2">
          <span>RECEIPT NO:</span>
          <span className="t-bold font-bold text-right">{data.receiptNumber}</span>
        </div>
        {data.originalReceiptNumber && data.originalReceiptNumber !== data.receiptNumber && (
          <div className="t-row flex justify-between gap-2">
            <span>ORIGINAL REF:</span>
            <span className="text-right">{data.originalReceiptNumber}</span>
          </div>
        )}
        {data.receiptVersion && data.receiptVersion > 1 && (
          <div className="t-row flex justify-between gap-2">
            <span>REVISION:</span>
            <span className="t-bold font-semibold text-right">
              v{data.receiptVersion} ({data.versionStatus === 'superseded' ? 'SUPERSEDED' : 'LATEST'})
            </span>
          </div>
        )}
        {data.transactionId && (
          <div className="t-row flex justify-between gap-2">
            <span>TXN ID:</span>
            <span className="text-right truncate max-w-[65%]">{data.transactionId}</span>
          </div>
        )}
        <div className="t-row flex justify-between gap-2">
          <span>DATE/TIME:</span>
          <span className="text-right">{data.dateTime}</span>
        </div>
        <div className="t-row flex justify-between gap-2">
          <span>CUSTOMER:</span>
          <span className="t-bold font-semibold text-right truncate max-w-[60%]">
            {data.customerName || 'Walk-in Customer'}
          </span>
        </div>
        {data.customerPhone && (
          <div className="t-row flex justify-between gap-2">
            <span>PHONE:</span>
            <span className="text-right">{data.customerPhone}</span>
          </div>
        )}
        {data.cashierName && (
          <div className="t-row flex justify-between gap-2">
            <span>SERVED BY:</span>
            <span className="text-right truncate max-w-[60%]">{data.cashierName}</span>
          </div>
        )}
        {data.approvedByName && data.approvalStatus === 'approved' && (
          <div className="t-row flex justify-between gap-2">
            <span>APPROVED BY:</span>
            <span className="text-right truncate max-w-[60%]">{data.approvedByName}</span>
          </div>
        )}
        {data.editedByName && (
          <div className="t-row flex justify-between gap-2">
            <span>EDITED BY:</span>
            <span className="text-right truncate max-w-[60%]">{data.editedByName}</span>
          </div>
        )}
        {data.editedAtIso && (
          <div className="t-row flex justify-between gap-2">
            <span>REVISED AT:</span>
            <span className="text-right">{data.editedAtIso.replace('T', ' ').slice(0, 16)}</span>
          </div>
        )}
      </div>

      <div className="t-sep border-t border-dashed border-slate-500 my-2" />

      {/* Itemized Lines */}
      <div className="t-row t-bold flex justify-between text-[10px] font-bold uppercase pb-1 border-b border-dashed border-slate-400">
        <span>ITEM / QTY x PRICE</span>
        <span>AMOUNT</span>
      </div>

      <div className="py-1.5 space-y-1.5">
        {data.items.length > 0 ? (
          data.items.map((item, idx) => (
            <div key={`${item.name}-${idx}`} className="t-item space-y-0.5">
              <div className="t-bold font-semibold break-words">{item.name}</div>
              <div className="t-row flex justify-between text-[10px] text-slate-800 pl-1">
                <span>
                  {item.qty} x {formatMoney(item.unitPrice, cur)}
                </span>
                <span className="t-bold font-semibold">{formatMoney(item.total, cur)}</span>
              </div>
            </div>
          ))
        ) : data.itemsDescription ? (
          <div className="text-[10px] break-words py-1">{data.itemsDescription}</div>
        ) : (
          <div className="text-[10px] text-slate-500">No items listed</div>
        )}
      </div>

      <div className="t-sep border-t border-dashed border-slate-500 my-2" />

      {/* Totals */}
      <div className="space-y-0.5 text-[10.5px]">
        <div className="t-row flex justify-between">
          <span>SUBTOTAL</span>
          <span>{formatMoney(data.subtotal, cur)}</span>
        </div>
        {(data.discount || 0) > 0 && (
          <div className="t-row flex justify-between">
            <span>DISCOUNT</span>
            <span>-{formatMoney(data.discount || 0, cur)}</span>
          </div>
        )}
        {data.vatEnabled && (data.vatAmount || 0) > 0 && (
          <div className="t-row flex justify-between">
            <span>
              VAT ({data.vatRate || 18}% {data.vatMode === 'inclusive' ? 'INCL' : 'EXCL'})
            </span>
            <span>{formatMoney(data.vatAmount || 0, cur)}</span>
          </div>
        )}

        <div className="t-sep-double border-t-2 border-double border-slate-900 my-1.5" />

        <div className="t-row t-bold flex justify-between font-extrabold text-[13px] py-0.5">
          <span>TOTAL</span>
          <span>{formatMoney(data.totalAmount, cur)}</span>
        </div>

        <div className="t-sep border-t border-dashed border-slate-500 my-1.5" />

        <div className="t-row flex justify-between">
          <span>PAYMENT METHOD</span>
          <span className="t-bold font-semibold">{methodLabel}</span>
        </div>
        <div className="t-row flex justify-between">
          <span>AMOUNT PAID</span>
          <span className="t-bold font-semibold">{formatMoney(data.amountPaid, cur)}</span>
        </div>
        {changeAmount > 0 && (
          <div className="t-row flex justify-between">
            <span>CHANGE</span>
            <span className="t-bold font-semibold">{formatMoney(changeAmount, cur)}</span>
          </div>
        )}
        <div className="t-row t-bold flex justify-between font-bold">
          <span>BALANCE</span>
          <span>{data.balanceDue > 0 ? formatMoney(data.balanceDue, cur) : 'PAID IN FULL'}</span>
        </div>
        {(data.refundAmount || 0) > 0 && (
          <div className="t-row t-bold flex justify-between font-bold text-rose-700">
            <span>REFUNDED</span>
            <span>-{formatMoney(data.refundAmount || 0, cur)}</span>
          </div>
        )}
      </div>

      {data.rejectionReason && (
        <>
          <div className="t-sep border-t border-dashed border-slate-500 my-2" />
          <div className="t-small text-[9.5px] text-rose-800 break-words">
            <span className="t-bold font-bold">REJECTION REASON:</span> {data.rejectionReason}
          </div>
        </>
      )}

      {data.notes && (
        <>
          <div className="t-sep border-t border-dashed border-slate-500 my-2" />
          <div className="t-small text-[9.5px] text-slate-700 break-words">
            <span className="t-bold font-bold">NOTE:</span> {data.notes}
          </div>
        </>
      )}

      <div className="t-sep border-t border-dashed border-slate-500 my-2" />

      {/* Footer & Non-TRA Disclaimer */}
      <div className="t-center text-center space-y-1.5">
        <div className="t-bold font-semibold text-[10px]">
          {data.footerMessage || 'Thank you for your business!'}
        </div>
        <div className="t-tiny text-[8.5px] text-slate-600 leading-tight border-t border-dotted border-slate-400 pt-1.5">
          {NON_TRA_RECEIPT_DISCLAIMER_EN}
        </div>
        <div className="t-tiny text-[8px] tracking-widest text-slate-400 uppercase pt-0.5">
          *** END OF RECEIPT ***
        </div>
      </div>
    </div>
  );
};
