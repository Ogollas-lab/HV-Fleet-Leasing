import { useState } from 'react';
import { MapPin, Plus } from 'lucide-react';
import {
  COMMON_KENYA_DESTINATIONS,
  PURPOSE_OF_HIRE_OPTIONS,
  type JourneyFormState,
} from '../utils/journey';

interface JourneyFieldsSectionProps {
  value: JourneyFormState;
  onChange: (next: JourneyFormState) => void;
  idPrefix: string;
  inheritedNote?: string;
}

const QUICK_ROUTES = [
  'Nairobi CBD',
  'JKIA Airport',
  'Naivasha',
  'Nairobi to Mombasa',
  'Kisumu',
  'Nakuru',
  'Eldoret',
  'Nanyuki',
];

export function JourneyFieldsSection({
  value,
  onChange,
  idPrefix,
  inheritedNote,
}: JourneyFieldsSectionProps) {
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const datalistId = `${idPrefix}-destinations-list`;

  const appendDestination = (place: string) => {
    const trimmed = value.destination.trim();
    if (!trimmed) {
      onChange({ ...value, destination: place });
      return;
    }
    const existingParts = trimmed
      .split(/[,;]+/)
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    if (existingParts.includes(place.toLowerCase())) return;
    onChange({ ...value, destination: `${trimmed}, ${place}` });
  };

  return (
    <section
      aria-labelledby={`${idPrefix}-journey-heading`}
      className="rounded-lg border border-[#E3E1DC] bg-[#FAF9F7] p-4 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3E1DC] pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-[#D97706] shrink-0" aria-hidden="true" />
          <h3
            id={`${idPrefix}-journey-heading`}
            className="text-sm font-semibold text-[#111214] tracking-tight"
          >
            Journey Information
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setShowQuickAdd((prev) => !prev)}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309] hover:text-[#111214] transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {showQuickAdd ? 'Hide quick locations' : 'Add location'}
        </button>
      </div>

      {inheritedNote && (
        <p className="text-xs text-[#536675] bg-white border border-[#E3E1DC] rounded-md px-3 py-2">
          {inheritedNote}
        </p>
      )}

      <div>
        <label
          htmlFor={`${idPrefix}-destination`}
          className="block text-sm font-medium text-[#111214] mb-1"
        >
          Destination *
        </label>
        <input
          id={`${idPrefix}-destination`}
          type="text"
          required
          maxLength={500}
          list={datalistId}
          value={value.destination}
          onChange={(e) => onChange({ ...value, destination: e.target.value })}
          placeholder="e.g. Nairobi to Mombasa, Naivasha, Kisumu"
          className="w-full h-11 sm:h-10 px-3 bg-white border border-[#D6D3CD] rounded-md text-base sm:text-sm text-[#111214] focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 focus:border-[#D97706]"
        />
        <datalist id={datalistId}>
          {COMMON_KENYA_DESTINATIONS.map((place) => (
            <option key={place} value={place} />
          ))}
        </datalist>
        <p className="mt-1 text-[11px] text-[#536675]">
          Search or type one or multiple travel locations separated by commas.
        </p>
        {showQuickAdd && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK_ROUTES.map((place) => (
              <button
                key={place}
                type="button"
                onClick={() => appendDestination(place)}
                className="px-2.5 py-1 rounded border border-[#D6D3CD] bg-white hover:bg-[#FEF3C7] hover:border-[#F59E0B] text-[11px] font-medium text-[#111214] transition-colors whitespace-nowrap shrink-0"
              >
                + {place}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <label
          htmlFor={`${idPrefix}-purpose`}
          className="block text-sm font-medium text-[#111214] mb-1"
        >
          Purpose of Hire *
        </label>
        <select
          id={`${idPrefix}-purpose`}
          required
          value={value.purposeOfHire}
          onChange={(e) => {
            const nextPurpose = e.target.value;
            onChange({
              ...value,
              purposeOfHire: nextPurpose,
              purposeOtherDetail: nextPurpose === 'Other' ? value.purposeOtherDetail : '',
            });
          }}
          className="w-full h-11 sm:h-10 px-3 bg-white border border-[#D6D3CD] rounded-md text-base sm:text-sm text-[#111214] focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 focus:border-[#D97706]"
        >
          <option value="">Select purpose of hire...</option>
          {PURPOSE_OF_HIRE_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      {value.purposeOfHire === 'Other' && (
        <div>
          <label
            htmlFor={`${idPrefix}-purpose-other`}
            className="block text-sm font-medium text-[#111214] mb-1"
          >
            Specify Purpose *
          </label>
          <input
            id={`${idPrefix}-purpose-other`}
            type="text"
            required
            maxLength={300}
            value={value.purposeOtherDetail}
            onChange={(e) => onChange({ ...value, purposeOtherDetail: e.target.value })}
            placeholder="Describe the specific purpose of hire..."
            className="w-full h-11 sm:h-10 px-3 bg-white border border-[#D6D3CD] rounded-md text-base sm:text-sm text-[#111214] focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 focus:border-[#D97706]"
          />
        </div>
      )}

      <div>
        <label
          htmlFor={`${idPrefix}-journey-desc`}
          className="block text-sm font-medium text-[#111214] mb-1"
        >
          Additional Journey Description / Special Instructions
        </label>
        <textarea
          id={`${idPrefix}-journey-desc`}
          rows={2}
          maxLength={1000}
          value={value.journeyDescription}
          onChange={(e) => onChange({ ...value, journeyDescription: e.target.value })}
          placeholder="Optional pickup points, flight details, overnight stops, or chauffeur instructions..."
          className="w-full p-3 bg-white border border-[#D6D3CD] rounded-md text-base sm:text-sm text-[#111214] focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 focus:border-[#D97706]"
        />
      </div>
    </section>
  );
}
