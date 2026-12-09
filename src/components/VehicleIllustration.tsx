import type { VehicleCategory } from '../types';

interface VehicleIllustrationProps {
  category: VehicleCategory;
  registrationNumber: string;
  color: string;
  compact?: boolean;
}

export function VehicleIllustration({
  category,
  registrationNumber,
  color,
  compact = false,
}: VehicleIllustrationProps) {
  const isSuv = category === 'SUV' || category === 'Crossover';

  return (
    <div
      className={`relative w-full min-w-0 bg-[#F7F8F6] border border-[#E2E7E8] rounded-md flex flex-col justify-between overflow-hidden ${
        compact ? 'p-2.5 h-24' : 'p-3 sm:p-3.5 h-28 sm:h-32'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs text-[#536675] min-w-0">
        <span className="font-mono-num font-semibold text-[#172B3A] tracking-wide bg-white border border-[#E2E7E8] px-2 py-0.5 rounded shrink-0">
          {registrationNumber}
        </span>
        <span className="truncate min-w-0 text-[#75818A]">{category} · {color}</span>
      </div>

      <div className="flex items-center justify-center my-auto min-w-0">
        {isSuv ? (
          <svg
            viewBox="0 0 240 84"
            className={compact ? 'w-32 sm:w-36 h-14 max-w-full' : 'w-44 sm:w-52 h-16 sm:h-20 max-w-full'}
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M22 54 L28 34 L62 30 L88 16 L176 16 L204 34 L218 40 L220 56 L200 56 A18 18 0 0 0 164 56 L82 56 A18 18 0 0 0 46 56 Z"
              fill="#FFFFFF"
              stroke="#172B3A"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path d="M90 21 L128 21 L128 34 L68 34 Z" fill="#E2E7E8" />
            <path d="M134 21 L172 21 L194 34 L134 34 Z" fill="#E2E7E8" />
            <circle cx="64" cy="58" r="14" fill="#172B3A" />
            <circle cx="64" cy="58" r="6" fill="#F7F8F6" />
            <circle cx="182" cy="58" r="14" fill="#172B3A" />
            <circle cx="182" cy="58" r="6" fill="#F7F8F6" />
            <line x1="12" y1="73" x2="228" y2="73" stroke="#E2E7E8" strokeWidth="1.5" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 240 84"
            className={compact ? 'w-32 sm:w-36 h-14 max-w-full' : 'w-44 sm:w-52 h-16 sm:h-20 max-w-full'}
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M20 56 L26 40 L64 34 L94 18 L162 18 L194 35 L220 42 L222 56 L200 56 A17 17 0 0 0 166 56 L82 56 A17 17 0 0 0 48 56 Z"
              fill="#FFFFFF"
              stroke="#172B3A"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path d="M96 23 L127 23 L127 35 L72 35 Z" fill="#E2E7E8" />
            <path d="M133 23 L160 23 L186 35 L133 35 Z" fill="#E2E7E8" />
            <circle cx="65" cy="58" r="13.5" fill="#172B3A" />
            <circle cx="65" cy="58" r="5.5" fill="#F7F8F6" />
            <circle cx="183" cy="58" r="13.5" fill="#172B3A" />
            <circle cx="183" cy="58" r="5.5" fill="#F7F8F6" />
            <line x1="12" y1="73" x2="228" y2="73" stroke="#E2E7E8" strokeWidth="1.5" />
          </svg>
        )}
      </div>
    </div>
  );
}
