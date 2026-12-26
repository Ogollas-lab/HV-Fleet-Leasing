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

export const COMMON_KENYA_DESTINATIONS = [
  'Nairobi CBD',
  'Westlands, Nairobi',
  'JKIA Airport',
  'Wilson Airport',
  'Nairobi to Mombasa',
  'Naivasha',
  'Nakuru',
  'Kisumu',
  'Eldoret',
  'Nanyuki',
  'Diani',
  'Nyeri',
  'Thika',
  'Kiambu',
  'Machakos',
  'Amboseli',
  'Maasai Mara',
  'Malindi',
  'Kilifi',
] as const;

export interface JourneyFormState {
  destination: string;
  purposeOfHire: string;
  purposeOtherDetail: string;
  journeyDescription: string;
}

export const EMPTY_JOURNEY_FORM: JourneyFormState = {
  destination: '',
  purposeOfHire: '',
  purposeOtherDetail: '',
  journeyDescription: '',
};

export function formatPurposeOfHire(
  purpose: string | null | undefined,
  otherDetail?: string | null
): string {
  if (!purpose) return 'Not recorded';
  if (purpose === 'Other' && otherDetail && otherDetail.trim()) {
    return `Other — ${otherDetail.trim()}`;
  }
  return purpose;
}

export function validateJourneyForm(form: JourneyFormState): string | null {
  if (!form.destination.trim()) {
    return 'Destination is required.';
  }
  if (!form.purposeOfHire.trim()) {
    return 'Purpose of Hire is required.';
  }
  if (form.purposeOfHire === 'Other' && !form.purposeOtherDetail.trim()) {
    return 'Please specify the purpose of hire when "Other" is selected.';
  }
  return null;
}

/**
 * Neutralize spreadsheet formula injection characters before quoting a CSV cell.
 */
export function csvSafeCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [
    headers.map(csvSafeCell).join(','),
    ...rows.map((row) => row.map(csvSafeCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
