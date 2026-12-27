import type { MessageTemplateCategory, SiteLanguage } from '../types/erp';

export interface DefaultMessageTemplateDef {
  key: string;
  category: MessageTemplateCategory;
  nameSw: string;
  nameEn: string;
  bodySw: string;
  bodyEn: string;
}

export const TEMPLATE_PLACEHOLDERS = [
  '{customer_name}',
  '{shop_name}',
  '{amount}',
  '{invoice_number}',
  '{balance}',
  '{product_name}',
  '{due_date}',
] as const;

export const TEMPLATE_CATEGORY_LABELS: Record<MessageTemplateCategory, { sw: string; en: string }> = {
  patient_follow_up: { sw: 'Ufuatiliaji wa Mgonjwa', en: 'Patient Follow-Up' },
  dosage_day_10: { sw: 'Dozi Siku ya 10', en: 'Dosage Day 10' },
  dosage_day_20: { sw: 'Dozi Siku ya 20', en: 'Dosage Day 20' },
  dosage_day_30: { sw: 'Dozi Siku ya 30', en: 'Dosage Day 30' },
  registered_non_purchaser: { sw: 'Mteja Mpya (Saa 72)', en: '72h Non-Purchaser' },
  thank_you: { sw: 'Asante kwa Ununuzi', en: 'Thank You After Purchase' },
  payment_received: { sw: 'Uthibitisho wa Malipo', en: 'Payment Received' },
  debt_reminder: { sw: 'Ukumbusho wa Deni', en: 'Debt Reminder' },
  outstanding_balance: { sw: 'Salio la Deni', en: 'Outstanding Balance' },
  proforma_invoice: { sw: 'Proforma Invoice', en: 'Proforma Invoice' },
  invoice: { sw: 'Ankara (Invoice)', en: 'Invoice Notification' },
  sales_receipt: { sw: 'Risiti ya Mauzo', en: 'Sales Receipt' },
  order_confirmation: { sw: 'Uthibitisho wa Oda', en: 'Order Confirmation' },
  order_status_update: { sw: 'Hali ya Oda', en: 'Order Status Update' },
  subscription_expiry: { sw: 'Kifurushi Kinakaribia Kuisha', en: 'Subscription Expiry' },
  subscription_confirmed: { sw: 'Kifurushi Kimethibitishwa', en: 'Subscription Confirmed' },
  general: { sw: 'Taarifa ya Kawaida', en: 'General Notice' },
  promotional: { sw: 'Ofa na Tangazo', en: 'Promotional Offer' },
  follow_up: { sw: 'Ufuatiliaji', en: 'Follow-Up' },
  check_in: { sw: 'Kuulizia Hali', en: 'Check-In' },
  broadcast: { sw: 'Tangazo la Jumla', en: 'Broadcast' },
};

/**
 * All 18 official bilingual templates required for FertiCare ERP Message Center.
 */
export const DEFAULT_18_MESSAGE_TEMPLATES: DefaultMessageTemplateDef[] = [
  {
    key: 'tpl_01_patient_follow_up',
    category: 'patient_follow_up',
    nameSw: '1. Ufuatiliaji wa Mgonjwa',
    nameEn: '1. Patient Follow-Up Check-In',
    bodySw: 'Habari {customer_name}, tunakusalimia kutoka {shop_name}. Tunapenda kujua unaendeleaje tangu utumie {product_name}. Tuko hapa kukusikiliza na kukupa huduma bora.',
    bodyEn: 'Hello {customer_name}, greetings from {shop_name}. We are checking in to see how you are doing since receiving {product_name}. Please let us know if we can assist you.',
  },
  {
    key: 'tpl_02_dosage_day_10',
    category: 'dosage_day_10',
    nameSw: '2. Ukumbusho wa Dozi — Siku ya 10',
    nameEn: '2. Dosage Day 10 Progress Check',
    bodySw: 'Habari {customer_name}, kutoka {shop_name}. Leo ni siku ya 10 tangu upokee {product_name} (zimebaki siku 20). Maendeleo yako yakoje hadi sasa? Tuko tayari kukusaidia.',
    bodyEn: 'Hello {customer_name}, from {shop_name}. Today is Day 10 of your {product_name} cycle (20 days remaining). How is your progress so far? Reach out if you need any support.',
  },
  {
    key: 'tpl_03_dosage_day_20',
    category: 'dosage_day_20',
    nameSw: '3. Ukumbusho wa Dozi — Siku ya 20',
    nameEn: '3. Dosage Day 20 Progress Check',
    bodySw: 'Habari {customer_name}, salamu kutoka {shop_name}. Leo ni siku ya 20 ya {product_name} (zimebaki siku 10 kukamilisha siku 30). Unajisikiaje na maendeleo yako?',
    bodyEn: 'Hello {customer_name}, checking in from {shop_name}. Today is Day 20 of your {product_name} cycle (10 days remaining). How are you feeling so far?',
  },
  {
    key: 'tpl_04_dosage_day_30',
    category: 'dosage_day_30',
    nameSw: '4. Kukamilika kwa Dozi — Siku ya 30',
    nameEn: '4. Dosage Day 30 Completion Notice',
    bodySw: 'Habari {customer_name}, kutoka {shop_name}. Mzunguko wako wa siku 30 wa {product_name} umekamilika leo. Tunakushauri uwasiliane na daktari au mtaalamu wa afya aliyehitimu kabla ya kuanza mzunguko wa pili.',
    bodyEn: 'Hello {customer_name}, from {shop_name}. Your 30-day cycle for {product_name} has ended today. Please consult a qualified healthcare professional before starting a second dosage cycle.',
  },
  {
    key: 'tpl_05_non_purchaser_72h',
    category: 'registered_non_purchaser',
    nameSw: '5. Mteja Aliyesajiliwa Bila Kununua (Saa 72)',
    nameEn: '5. Registered Non-Purchasing Customer (72h)',
    bodySw: 'Habari {customer_name}, karibu tena {shop_name}. Tuliona ulijisajili nasi hivi karibuni na bado hujapata huduma. Je, kuna swali au bidhaa yoyote unayohitaji msaada nayo leo?',
    bodyEn: 'Hello {customer_name}, warm greetings from {shop_name}. We noticed you registered recently and have not placed an order yet. Is there anything we can help you with today?',
  },
  {
    key: 'tpl_06_thank_you',
    category: 'thank_you',
    nameSw: '6. Asante kwa Ununuzi',
    nameEn: '6. Thank You After Purchase',
    bodySw: 'Asante sana {customer_name} kwa kununua {product_name} katika {shop_name} (Risiti #{invoice_number}, Kiasi: {amount}). Tunathamini imani yako kwetu!',
    bodyEn: 'Thank you {customer_name} for purchasing {product_name} from {shop_name} (Receipt #{invoice_number}, Amount: {amount}). We truly appreciate your trust!',
  },
  {
    key: 'tpl_07_payment_received',
    category: 'payment_received',
    nameSw: '7. Uthibitisho wa Malipo Yaliyopokelewa',
    nameEn: '7. Payment Received Confirmation',
    bodySw: 'Habari {customer_name}, tumepokea malipo yako ya {amount} katika {shop_name} kwa kumbukumbu #{invoice_number}. Salio lililobaki ni {balance}. Asante sana!',
    bodyEn: 'Hello {customer_name}, we have received your payment of {amount} at {shop_name} for ref #{invoice_number}. Remaining balance: {balance}. Thank you!',
  },
  {
    key: 'tpl_08_debt_reminder',
    category: 'debt_reminder',
    nameSw: '8. Ukumbusho wa Deni',
    nameEn: '8. Friendly Debt Reminder',
    bodySw: 'Habari {customer_name}, tunakukumbusha kwa heshima kuwa una salio la {balance} katika {shop_name} (tarehe ya mwisho: {due_date}). Tafadhali wasiliana nasi kukamilisha malipo. Asante.',
    bodyEn: 'Hello {customer_name}, a polite reminder from {shop_name} that your balance of {balance} is due on {due_date}. Please contact us to arrange payment. Thank you.',
  },
  {
    key: 'tpl_09_outstanding_balance',
    category: 'outstanding_balance',
    nameSw: '9. Taarifa ya Salio la Akaunti',
    nameEn: '9. Outstanding Balance Statement',
    bodySw: 'Habari {customer_name}, taarifa ya akaunti yako {shop_name} inaonyesha salio la {balance} kufikia {due_date}. Kwa maelezo au risiti, wasiliana nasi muda wowote.',
    bodyEn: 'Hello {customer_name}, your current account statement at {shop_name} reflects an outstanding balance of {balance} as of {due_date}. Reach out for a full statement.',
  },
  {
    key: 'tpl_10_proforma_invoice',
    category: 'proforma_invoice',
    nameSw: '10. Taarifa ya Proforma Invoice',
    nameEn: '10. Proforma Invoice Sent',
    bodySw: 'Habari {customer_name}, Proforma Invoice #{invoice_number} ya kiasi cha {amount} kutoka {shop_name} iko tayari (halali hadi {due_date}). Tafadhali thibitisha ili tuandae oda yako.',
    bodyEn: 'Hello {customer_name}, Proforma Invoice #{invoice_number} for {amount} from {shop_name} is ready (valid until {due_date}). Please confirm so we can process your order.',
  },
  {
    key: 'tpl_11_invoice',
    category: 'invoice',
    nameSw: '11. Taarifa ya Ankara (Invoice)',
    nameEn: '11. Invoice Issued Notification',
    bodySw: 'Habari {customer_name}, Ankara (Invoice) #{invoice_number} ya {amount} kutoka {shop_name} imetolewa. Tarehe ya malipo ni {due_date}. Salio: {balance}.',
    bodyEn: 'Hello {customer_name}, Invoice #{invoice_number} for {amount} has been issued by {shop_name}. Payment due date: {due_date}. Balance due: {balance}.',
  },
  {
    key: 'tpl_12_sales_receipt',
    category: 'sales_receipt',
    nameSw: '12. Taarifa ya Risiti ya Mauzo',
    nameEn: '12. Sales Receipt Notification',
    bodySw: 'Habari {customer_name}, Risiti #{invoice_number} kutoka {shop_name} imetolewa kwa malipo ya {amount} (Salio: {balance}). Asante kwa kufanya biashara nasi.',
    bodyEn: 'Hello {customer_name}, Receipt #{invoice_number} from {shop_name} has been issued for {amount} paid (Balance: {balance}). Thank you for shopping with us.',
  },
  {
    key: 'tpl_13_order_confirmation',
    category: 'order_confirmation',
    nameSw: '13. Uthibitisho wa Oda',
    nameEn: '13. Order Confirmation',
    bodySw: 'Habari {customer_name}, oda yako #{invoice_number} ya {product_name} ({amount}) katika {shop_name} imepokelewa na kuthibitishwa. Tutakujulisha punde itakapokuwa tayari.',
    bodyEn: 'Hello {customer_name}, your order #{invoice_number} for {product_name} ({amount}) at {shop_name} has been confirmed. We will notify you once it is ready.',
  },
  {
    key: 'tpl_14_order_status_update',
    category: 'order_status_update',
    nameSw: '14. Taarifa ya Hali ya Oda',
    nameEn: '14. Order Status Update',
    bodySw: 'Habari {customer_name}, oda yako #{invoice_number} katika {shop_name} sasa iko tayari kwa kuchukuliwa au kuletwa. Tafadhali wasiliana nasi kwa uratibu.',
    bodyEn: 'Hello {customer_name}, your order #{invoice_number} at {shop_name} is now ready for pickup or delivery. Please contact us to coordinate.',
  },
  {
    key: 'tpl_15_subscription_expiry',
    category: 'subscription_expiry',
    nameSw: '15. Ukumbusho wa Kifurushi Kuisha',
    nameEn: '15. Subscription Expiry Reminder',
    bodySw: 'Habari {customer_name}, kifurushi cha {shop_name} kinakaribia kuisha tarehe {due_date}. Tafadhali huisha kifurushi chako (Kiasi: {amount}) ili kuendelea kutumia huduma bila kukwama.',
    bodyEn: 'Hello {customer_name}, the subscription for {shop_name} expires on {due_date}. Please renew your package ({amount}) to continue uninterrupted service.',
  },
  {
    key: 'tpl_16_subscription_confirmed',
    category: 'subscription_confirmed',
    nameSw: '16. Uthibitisho wa Kifurushi Kuanza',
    nameEn: '16. Subscription Payment Confirmed',
    bodySw: 'Habari {customer_name}, malipo ya kifurushi cha {shop_name} ({amount}) yamethibitishwa! Kifurushi chako kiko hai hadi {due_date}. Asante!',
    bodyEn: 'Hello {customer_name}, your subscription payment ({amount}) for {shop_name} is approved! Your plan is active until {due_date}. Thank you!',
  },
  {
    key: 'tpl_17_general',
    category: 'general',
    nameSw: '17. Taarifa ya Kawaida ya Duka',
    nameEn: '17. General Business Notice',
    bodySw: 'Habari {customer_name}, taarifa kutoka {shop_name}: tuko wazi kukuhudumia kila siku kwa huduma za uhakika za {product_name}. Karibu sana!',
    bodyEn: 'Hello {customer_name}, update from {shop_name}: we are open and ready to serve you with quality {product_name}. We look forward to seeing you!',
  },
  {
    key: 'tpl_18_promotional',
    category: 'promotional',
    nameSw: '18. Tangazo la Ofa Maalum',
    nameEn: '18. Promotional Offer',
    bodySw: 'Habari {customer_name}, ofa maalum kutoka {shop_name}! Pata {product_name} kwa bei nafuu ya {amount} hadi {due_date}. Wasiliana nasi leo kabla ofa haijaisha!',
    bodyEn: 'Hello {customer_name}, special offer from {shop_name}! Get {product_name} for {amount} valid until {due_date}. Contact us today while stocks last!',
  },
];

export interface TemplateVariables {
  customer_name?: string;
  shop_name?: string;
  amount?: string;
  invoice_number?: string;
  balance?: string;
  product_name?: string;
  due_date?: string;
}

export function renderMessageTemplate(body: string, vars: TemplateVariables): string {
  return body
    .replace(/\{customer_name\}/gi, vars.customer_name || 'Customer')
    .replace(/\{shop_name\}/gi, vars.shop_name || 'Shop')
    .replace(/\{amount\}/gi, vars.amount || 'TZS 0')
    .replace(/\{invoice_number\}/gi, vars.invoice_number || '-')
    .replace(/\{balance\}/gi, vars.balance || 'TZS 0')
    .replace(/\{product_name\}/gi, vars.product_name || 'Product')
    .replace(/\{due_date\}/gi, vars.due_date || '-');
}

export function getDefaultTemplateText(def: DefaultMessageTemplateDef, lang: SiteLanguage): { name: string; body: string } {
  return {
    name: lang === 'sw' ? def.nameSw : def.nameEn,
    body: lang === 'sw' ? def.bodySw : def.bodyEn,
  };
}
