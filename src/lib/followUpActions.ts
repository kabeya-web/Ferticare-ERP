import type { FollowUpActionCode, FollowUpItem } from '../types/erp';

export interface FollowUpActionDefinition {
  code: FollowUpActionCode;
  label: string;
  description: string;
  buttonLabel: string;
  category: 'contact' | 'schedule' | 'sales' | 'workflow';
}

/**
 * Exact 10 predefined Recommendation Actions allowed for Follow-Up records.
 * Free-text entry is strictly disallowed for new/updated recommendations.
 */
export const PREDEFINED_FOLLOW_UP_ACTIONS: readonly FollowUpActionDefinition[] = [
  {
    code: 'call_customer',
    label: 'Call Customer',
    description: 'Display saved phone number with direct call option and call-log prompt',
    buttonLabel: 'Call Customer',
    category: 'contact',
  },
  {
    code: 'send_sms',
    label: 'Send SMS',
    description: 'Open SMS composer pre-filled with customer phone number (requires confirmation)',
    buttonLabel: 'Compose SMS',
    category: 'contact',
  },
  {
    code: 'send_whatsapp',
    label: 'Send WhatsApp Message',
    description: 'Open WhatsApp message preview & composer for customer phone',
    buttonLabel: 'Compose WhatsApp',
    category: 'contact',
  },
  {
    code: 'schedule_follow_up',
    label: 'Schedule Follow-Up',
    description: 'Open date & time scheduler to set the next follow-up reminder',
    buttonLabel: 'Schedule Date/Time',
    category: 'schedule',
  },
  {
    code: 'send_payment_reminder',
    label: 'Send Payment Reminder',
    description: 'Prepare a payment reminder using the customer’s real outstanding balance',
    buttonLabel: 'Payment Reminder',
    category: 'sales',
  },
  {
    code: 'send_product_info',
    label: 'Send Product Information',
    description: 'Select real products from the shop catalogue and compose an info message',
    buttonLabel: 'Product Info',
    category: 'sales',
  },
  {
    code: 'invite_to_shop',
    label: 'Invite Customer to Visit Shop',
    description: 'Compose a shop visit invitation with address, hours, and contact details',
    buttonLabel: 'Invite to Shop',
    category: 'contact',
  },
  {
    code: 'escalate_to_owner',
    label: 'Escalate to Shop Owner',
    description: 'Flag and notify the shop owner with an audit-logged escalation note',
    buttonLabel: 'Escalate to Owner',
    category: 'workflow',
  },
  {
    code: 'mark_completed',
    label: 'Mark as Completed',
    description: 'Mark this follow-up completed and record the staff member who closed it',
    buttonLabel: 'Mark Completed',
    category: 'workflow',
  },
  {
    code: 'no_further_action',
    label: 'No Further Action',
    description: 'Close the follow-up cleanly while preserving full conversation history',
    buttonLabel: 'Close (No Action)',
    category: 'workflow',
  },
] as const;

export const FOLLOW_UP_ACTION_BY_CODE: Record<FollowUpActionCode, FollowUpActionDefinition> =
  PREDEFINED_FOLLOW_UP_ACTIONS.reduce(
    (acc, item) => {
      acc[item.code] = item;
      return acc;
    },
    {} as Record<FollowUpActionCode, FollowUpActionDefinition>
  );

export const FOLLOW_UP_ACTION_CODES: readonly FollowUpActionCode[] =
  PREDEFINED_FOLLOW_UP_ACTIONS.map((a) => a.code);

export function isValidFollowUpActionCode(value: unknown): value is FollowUpActionCode {
  return typeof value === 'string' && value in FOLLOW_UP_ACTION_BY_CODE;
}

export function getFollowUpActionLabel(code: FollowUpActionCode): string {
  return FOLLOW_UP_ACTION_BY_CODE[code].label;
}

/**
 * Attempts to map an existing label or historical free-text string to one of the 10 predefined codes.
 * Returns null if the historical text does not clearly match a standard option (so it can be preserved as legacy).
 */
export function matchPredefinedActionCode(rawText?: string | null): FollowUpActionCode | null {
  if (!rawText) return null;
  const normalized = rawText.trim().toLowerCase();
  if (!normalized) return null;

  // Direct code or exact label match
  for (const def of PREDEFINED_FOLLOW_UP_ACTIONS) {
    if (normalized === def.code || normalized === def.label.toLowerCase()) {
      return def.code;
    }
  }

  // Clear historical synonyms (only unambiguous matches; otherwise preserve as legacy)
  if (/\b(payment reminder|debt reminder|remind.*pay|outstanding balance|settle balance|unpaid balance)\b/.test(normalized)) {
    return 'send_payment_reminder';
  }
  if (/\b(whatsapp|wa message|chat on whatsapp)\b/.test(normalized)) {
    return 'send_whatsapp';
  }
  if (/\b(send sms|text message|sms reminder|send a text)\b/.test(normalized)) {
    return 'send_sms';
  }
  if (/\b(product info|product details|share product|catalogue|catalog|price list)\b/.test(normalized)) {
    return 'send_product_info';
  }
  if (/\b(invite.*visit|visit shop|visit clinic|come to shop|in-person visit)\b/.test(normalized)) {
    return 'invite_to_shop';
  }
  if (/\b(escalate|shop owner|notify owner|owner review)\b/.test(normalized)) {
    return 'escalate_to_owner';
  }
  if (/\b(no further action|no action needed|close without action)\b/.test(normalized)) {
    return 'no_further_action';
  }
  if (/\b(mark.*completed|mark complete|completed)\b/.test(normalized)) {
    return 'mark_completed';
  }
  if (/\b(schedule.*follow|reschedule|book follow)\b/.test(normalized)) {
    return 'schedule_follow_up';
  }
  if (/^(call|phone call|call customer|ring customer|call to)/.test(normalized)) {
    return 'call_customer';
  }

  return null;
}

export interface ResolvedFollowUpAction {
  code: FollowUpActionCode | null;
  label: string;
  isLegacy: boolean;
  legacyText?: string;
}

/**
 * Resolves a follow-up item's recommendation action without losing or overwriting historical free-text entries.
 */
export function resolveFollowUpAction(
  item: Pick<FollowUpItem, 'recommendedAction' | 'recommendedActionCode' | 'legacyRecommendedAction'>
): ResolvedFollowUpAction {
  if (isValidFollowUpActionCode(item.recommendedActionCode)) {
    return {
      code: item.recommendedActionCode,
      label: FOLLOW_UP_ACTION_BY_CODE[item.recommendedActionCode].label,
      isLegacy: false,
      legacyText: item.legacyRecommendedAction || undefined,
    };
  }

  const matched = matchPredefinedActionCode(item.recommendedAction);
  if (matched) {
    return {
      code: matched,
      label: FOLLOW_UP_ACTION_BY_CODE[matched].label,
      isLegacy: false,
      legacyText:
        item.recommendedAction &&
        item.recommendedAction.trim().toLowerCase() !== FOLLOW_UP_ACTION_BY_CODE[matched].label.toLowerCase()
          ? item.recommendedAction
          : undefined,
    };
  }

  const raw = (item.recommendedAction || '').trim();
  if (raw) {
    return {
      code: null,
      label: raw,
      isLegacy: true,
      legacyText: raw,
    };
  }

  return {
    code: 'call_customer',
    label: FOLLOW_UP_ACTION_BY_CODE.call_customer.label,
    isLegacy: false,
  };
}
