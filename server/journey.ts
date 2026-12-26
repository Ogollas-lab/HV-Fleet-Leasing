export const PURPOSE_OF_HIRE_OPTIONS = [
  'Business / Corporate Travel',
  'Personal Use',
  'Airport Transfer',
  'Tourism / Safari',
  'Wedding / Event',
  'Chauffeur Services',
  'Staff Transportation',
  'Delivery / Logistics',
  'School / Institutional Transport',
  'Other',
] as const;

export type PurposeOfHire = (typeof PURPOSE_OF_HIRE_OPTIONS)[number];

export interface JourneyFields {
  destination: string;
  purposeOfHire: PurposeOfHire;
  purposeOtherDetail: string | null;
  journeyDescription: string | null;
}

export interface JourneyValidationResult {
  ok: true;
  value: JourneyFields;
}

export interface JourneyValidationError {
  ok: false;
  error: string;
}

const MAX_DESTINATION_LEN = 500;
const MAX_OTHER_DETAIL_LEN = 300;
const MAX_DESCRIPTION_LEN = 1000;

export function isValidPurposeOfHire(value: unknown): value is PurposeOfHire {
  return (
    typeof value === 'string' &&
    (PURPOSE_OF_HIRE_OPTIONS as readonly string[]).includes(value)
  );
}

export function normalizeJourneyText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateJourneyFields(
  input: {
    destination?: unknown;
    purposeOfHire?: unknown;
    purposeOtherDetail?: unknown;
    journeyDescription?: unknown;
  },
  options: { requireFields?: boolean } = {}
): JourneyValidationResult | JourneyValidationError {
  const requireFields = options.requireFields !== false;
  const destination = normalizeJourneyText(input.destination);
  const purposeRaw = normalizeJourneyText(input.purposeOfHire);
  const purposeOtherDetail = normalizeJourneyText(input.purposeOtherDetail);
  const journeyDescription = normalizeJourneyText(input.journeyDescription);

  if (requireFields && !destination) {
    return { ok: false, error: 'Destination is required.' };
  }
  if (destination.length > MAX_DESTINATION_LEN) {
    return { ok: false, error: `Destination must be ${MAX_DESTINATION_LEN} characters or fewer.` };
  }

  if (requireFields && !purposeRaw) {
    return { ok: false, error: 'Purpose of Hire is required.' };
  }
  if (purposeRaw && !isValidPurposeOfHire(purposeRaw)) {
    return { ok: false, error: 'Please select a valid Purpose of Hire option.' };
  }

  if (purposeRaw === 'Other' && !purposeOtherDetail) {
    return { ok: false, error: 'Please specify the purpose when "Other" is selected.' };
  }
  if (purposeOtherDetail.length > MAX_OTHER_DETAIL_LEN) {
    return { ok: false, error: `Specified purpose must be ${MAX_OTHER_DETAIL_LEN} characters or fewer.` };
  }
  if (journeyDescription.length > MAX_DESCRIPTION_LEN) {
    return { ok: false, error: `Journey description must be ${MAX_DESCRIPTION_LEN} characters or fewer.` };
  }

  return {
    ok: true,
    value: {
      destination,
      purposeOfHire: purposeRaw as PurposeOfHire,
      purposeOtherDetail: purposeRaw === 'Other' ? purposeOtherDetail : null,
      journeyDescription: journeyDescription || null,
    },
  };
}

export function formatPurposeDisplay(
  purpose: string | null | undefined,
  otherDetail?: string | null
): string {
  if (!purpose) return 'Not recorded';
  if (purpose === 'Other' && otherDetail && otherDetail.trim()) {
    return `Other — ${otherDetail.trim()}`;
  }
  return purpose;
}

export function hasJourneyInput(body: Record<string, unknown>): boolean {
  return (
    body.destination !== undefined ||
    body.purposeOfHire !== undefined ||
    body.purposeOtherDetail !== undefined ||
    body.journeyDescription !== undefined
  );
}
