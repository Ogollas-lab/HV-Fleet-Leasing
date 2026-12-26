import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  FileEdit,
  KeyRound,
  LifeBuoy,
  Search,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import type { AuthUser } from '../types';
import type { NavTab } from '../components/Layout';

interface HelpSupportPageProps {
  user: AuthUser;
  onNavigate: (tab: NavTab) => void;
}

interface GuideSubsection {
  title: string;
  steps?: string[];
  paragraphs?: string[];
  codeExample?: string;
  bullets?: string[];
}

interface PolicyNotice {
  title: string;
  tone: 'amber' | 'slate';
  items: string[];
}

interface HelpSection {
  id: string;
  number: string;
  title: string;
  summary: string;
  audience: 'ALL' | 'ADMIN';
  icon: typeof BookOpen;
  keywords: string[];
  quickLink?: { label: string; tab: NavTab; adminOnly?: boolean };
  subsections: GuideSubsection[];
  notices?: PolicyNotice[];
}

const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'clients-bookings',
    number: '01',
    title: 'Registering Clients and Creating Bookings',
    summary: 'Capture verified client identification, schedule reservations, and apply the 24-hour date format.',
    audience: 'ALL',
    icon: UserPlus,
    keywords: [
      'register a client',
      'new client',
      'create a booking',
      'existing client',
      'date and time',
      'YYYY-MM-DD',
      'booking status',
      'active',
      'reserved',
      'confirmed',
      'enquiry',
      'lease',
    ],
    quickLink: { label: 'Open Clients', tab: 'clients' },
    subsections: [
      {
        title: 'Registering a new client',
        steps: [
          'Open the Clients page from the navigation sidebar.',
          'Click Register Client.',
          'Enter the client’s required details: Full Name (or Company Name), Phone Number, National ID / Passport, and Driver Licence Number, along with optional email, address, and internal notes.',
          'Click Register Client to save the record.',
        ],
        paragraphs: [
          'Once the new client record is saved, open Bookings & Leases and click New Booking (or Direct Collection / Lease for an immediate handover) and select the newly registered client.',
        ],
      },
      {
        title: 'Booking for an existing client',
        steps: [
          'Open Bookings & Leases and click New Booking.',
          'Select the registered client from the Client dropdown.',
          'Choose the vehicle from the fleet list.',
          'Enter the Collection Date & Time.',
          'Enter the Expected Return Date & Time.',
          'Enter the Agreed Charge (KSh) for the rental period and choose Confirmed Reservation or Tentative Enquiry.',
          'Complete the Journey Information section: enter the Destination (one or multiple locations), select the Purpose of Hire (and specify details if choosing Other), plus any optional journey instructions.',
          'Review all booking details and click Save Booking.',
        ],
      },
      {
        title: 'Date and time format',
        paragraphs: [
          'Dates and times follow the 24-hour YYYY-MM-DD HH:mm convention (year-month-day followed by 24-hour time). The booking form’s date-time selector captures and stores this exact timestamp.',
          'The Expected Return Date & Time must always be strictly later than the Collection Date & Time.',
        ],
        codeExample: '2026-12-07 14:30',
      },
      {
        title: 'How booking and lease status works',
        bullets: [
          'CONFIRMED Reservation: Marks an AVAILABLE vehicle as RESERVED for future scheduled collection and checks automatically for overlapping reservations or maintenance holds.',
          'ENQUIRY: Records a tentative request without locking vehicle availability until confirmed.',
          'ACTIVE Lease: Created when vehicle collection is confirmed (via Collect & Activate or Direct Collection / Lease), transitioning the vehicle to LEASED.',
          'OVERDUE: Flagged automatically by the system if an active lease passes its Expected Return Date & Time without a recorded return.',
        ],
      },
    ],
  },
  {
    id: 'collection',
    number: '02',
    title: 'Reservations and Vehicle Collection',
    summary: 'Hand over reserved vehicles accurately at collection and follow cancellation and late-arrival policies.',
    audience: 'ALL',
    icon: KeyRound,
    keywords: [
      'vehicle collection',
      'collect',
      'mark picked up',
      'reservation',
      'handover',
      'late collection',
      'cancellation',
      'refund',
      'activate lease',
    ],
    quickLink: { label: 'Open Bookings & Leases', tab: 'bookings-leases' },
    subsections: [
      {
        title: 'Processing a client vehicle collection',
        steps: [
          'Open Bookings & Leases and select the Bookings & Enquiries tab.',
          'Find the client’s CONFIRMED reservation.',
          'Click Collect & Activate to open the handover form (or Direct Collection / Lease for a walk-in without a prior booking).',
          'Verify the Journey Information (automatically carried forward from the booking, or entered fresh for direct leases), confirm collection odometer mileage, inspection condition notes, and applicable lease terms, then save to activate the lease.',
        ],
      },
    ],
    notices: [
      {
        title: 'Reservation & Collection Policy Notices',
        tone: 'amber',
        items: [
          'A late collection by the client does not automatically reduce or change the agreed booking charge.',
          'Money paid toward a reservation is not automatically refunded when that reservation is cancelled; any approved exception or adjustment requires Administrator review.',
        ],
      },
    ],
  },
  {
    id: 'payments',
    number: '03',
    title: 'Recording Payments',
    summary: 'Log client rental payments with unique references while preserving two-step verification controls.',
    audience: 'ALL',
    icon: CreditCard,
    keywords: [
      'record a payment',
      'payments',
      'mpesa',
      'm-pesa',
      'paybill',
      'bank transfer',
      'cash',
      'verification',
      'outstanding balance',
      'duplicate reference',
    ],
    quickLink: { label: 'Open Payments', tab: 'payments' },
    subsections: [
      {
        title: 'How to record a client payment',
        steps: [
          'Open the Payments section from the sidebar.',
          'Click Record Payment and select the relevant lease.',
          'Enter the exact Amount Paid (KSh) received.',
          'Select the payment method (M-Pesa PayBill or Bank Transfer; any cash or non-standard settlement must follow Administrator reconciliation procedures) and enter the unique transaction reference and payment date.',
          'Review the lease outstanding balance and payment details carefully.',
          'Click Submit Recording to save the payment.',
        ],
      },
    ],
    notices: [
      {
        title: 'Payment Validation & Verification Rules',
        tone: 'slate',
        items: [
          'Do not record a payment amount greater than the lease’s remaining outstanding balance.',
          'Duplicate M-Pesa or bank transaction references are automatically blocked to prevent double counting.',
          'Recorded payments enter as Recorded Unverified and must be verified by an Administrator before confirming revenue or clearing verified balances.',
        ],
      },
    ],
  },
  {
    id: 'returns-inspections',
    number: '04',
    title: 'Vehicle Returns and Inspections',
    summary: 'Record actual vehicle returns, inspect odometer and body condition, and release vehicles safely.',
    audience: 'ALL',
    icon: ClipboardCheck,
    keywords: [
      'return a vehicle',
      'returns',
      'inspection',
      'overdue',
      'damage',
      'repair',
      'mileage',
      'pending inspection',
    ],
    quickLink: { label: 'Open Bookings & Leases', tab: 'bookings-leases' },
    subsections: [
      {
        title: 'Recording a return and completing inspection',
        steps: [
          'Open Bookings & Leases and select the Leases tab.',
          'Find the relevant ACTIVE or OVERDUE lease and click Record Return.',
          'Enter the actual return odometer mileage (at or above the collection reading) and confirm. The lease moves to Pending Inspection and holds the vehicle Unavailable.',
          'Click Inspect on that lease to complete the return inspection.',
          'Confirm the verified mileage, enter condition observations, and check the damage option if any damage or issues are present (including description, estimated repair cost, and client liability).',
          'Click Complete Inspection to close the lease.',
        ],
      },
    ],
    notices: [
      {
        title: 'Return & Inspection Safeguards',
        tone: 'amber',
        items: [
          'Overdue leases are automatically flagged by the system as soon as the expected return date and time have passed.',
          'Record every scratch, dent, or mechanical fault accurately during the return inspection. Reporting damage automatically logs an incident and moves the vehicle to Repair.',
          'A vehicle only becomes Available for future bookings after the return inspection completes cleanly.',
        ],
      },
    ],
  },
  {
    id: 'corrections-edits',
    number: '05',
    title: 'Correcting Mistakes and Editing Records',
    summary: 'Update client contact details cleanly and escalate protected booking or financial corrections.',
    audience: 'ALL',
    icon: FileEdit,
    keywords: [
      'edit client details',
      'correct mistakes',
      'edit booking',
      'edit record',
      'daily rate',
      'admin',
      'permission',
    ],
    quickLink: { label: 'Open Clients', tab: 'clients' },
    subsections: [
      {
        title: 'Editing client details',
        steps: [
          'Open Clients from the navigation menu.',
          'Find and click the relevant client to open their profile.',
          'Click Edit Contact & Notes near the top of the profile.',
          'Correct the phone number, email address, physical address, or internal notes.',
          'Save the updated details.',
        ],
        paragraphs: [
          'National ID / Passport and Driver Licence numbers are protected once registered. Contact an Administrator if an identity document number requires correction.',
        ],
      },
      {
        title: 'Editing booking and financial information',
        paragraphs: [
          'Changes to booking dates, collection times, expected return times, agreed rental charges, or verified payments directly impact company revenue, owner payouts, and audit compliance.',
        ],
        bullets: [
          'Only an authorised Administrator can approve and apply financial adjustments, payment verifications, or restricted booking/ledger corrections.',
          'Employees must contact their Administrator promptly whenever a booking charge, schedule correction, or payment adjustment is needed.',
        ],
      },
    ],
  },
  {
    id: 'admin-guide',
    number: '06',
    title: 'Administrator Guide',
    summary: 'Manage fleet registration, owner agreements, staff access, and monthly financial reporting.',
    audience: 'ADMIN',
    icon: ShieldCheck,
    keywords: [
      'register a vehicle',
      'owner agreement',
      'no agreement',
      'employee password reset',
      'staff',
      'roles',
      'deactivate',
      'monthly reports',
      'reports',
      'profitability',
      'expenses',
      'owner payouts',
      'csv',
      'excel',
    ],
    quickLink: { label: 'Open Reports', tab: 'reports' },
    subsections: [
      {
        title: 'Registering vehicles and owner terms',
        steps: [
          'Open Vehicles and click Register Vehicle.',
          'Ensure the vehicle owner is registered under Ownership & Profit (if external or financed).',
          'Enter the vehicle registration number, VIN/chassis, make, model, year, category, current mileage, daily rate, insurance policy details, and next service date, then save.',
          'Open Ownership & Profit and configure the vehicle’s Ownership Arrangement and owner payment terms.',
        ],
        paragraphs: [
          'Configure ownership and owner payment terms for every vehicle so owner obligations and net profitability are captured accurately in financial reports.',
        ],
      },
      {
        title: 'Managing staff and access',
        bullets: [
          'Open Staff & Access to manage company employee and administrator accounts.',
          'Create new employee accounts with secure temporary passwords (rotated automatically on first login).',
          'Assign or change permitted company roles (Operations Employee or Administrator).',
          'Reset employee passwords cleanly—active sessions are revoked immediately and must-change enforcement is applied.',
          'Activate or deactivate staff accounts without deleting historical bookings, payments, or audit records.',
        ],
      },
      {
        title: 'Reports and financial performance',
        steps: [
          'Open Reports from the sidebar.',
          'Select the reporting window you wish to review (All Time, Last 30 Days, Last 7 Days, or Today).',
          'Examine Verified Revenue, Owner Obligations, Expenses, Net Contribution, and Fleet Utilisation across vehicles.',
        ],
        paragraphs: [
          'Where CSV downloads are provided (such as the Audit Trail export under Governance & Audit), files download in spreadsheet-safe CSV format for review in Microsoft Excel.',
        ],
      },
      {
        title: 'Vehicles without owner agreements',
        paragraphs: [
          'A vehicle showing No Agreement / Not configured has not yet had its ownership arrangement and owner payout terms configured under Ownership & Profit.',
          'Until its owner payment terms are configured by an Administrator, no automated owner payout obligations are calculated for that vehicle in profitability and financial summaries.',
        ],
      },
    ],
  },
];

const QUICK_SEARCH_TOPICS: Array<{ label: string; query: string }> = [
  { label: 'All Sections', query: '' },
  { label: 'Register a client', query: 'Register a client' },
  { label: 'Create a booking', query: 'Create a booking' },
  { label: 'Vehicle collection', query: 'Vehicle collection' },
  { label: 'Record a payment', query: 'Record a payment' },
  { label: 'Return a vehicle', query: 'Return a vehicle' },
  { label: 'Edit client details', query: 'Edit client details' },
  { label: 'Register a vehicle', query: 'Register a vehicle' },
  { label: 'Password reset', query: 'Employee password reset' },
  { label: 'Monthly reports', query: 'Monthly reports' },
];

function sectionMatchesQuery(section: HelpSection, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const haystack: string[] = [
    section.title,
    section.summary,
    ...section.keywords,
    ...section.subsections.flatMap((sub) => [
      sub.title,
      ...(sub.steps || []),
      ...(sub.paragraphs || []),
      ...(sub.bullets || []),
      sub.codeExample || '',
    ]),
    ...(section.notices?.flatMap((n) => [n.title, ...n.items]) || []),
  ];

  const terms = q.split(/\s+/).filter(Boolean);
  const combined = haystack.join(' ').toLowerCase();
  return terms.every((term) => combined.includes(term));
}

export function HelpSupportPage({ user, onNavigate }: HelpSupportPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [openIds, setOpenIds] = useState<string[]>(['clients-bookings']);

  const filteredSections = useMemo(
    () => HELP_SECTIONS.filter((sec) => sectionMatchesQuery(sec, searchQuery)),
    [searchQuery]
  );

  const isSearching = searchQuery.trim().length > 0;

  const toggleSection = (id: string) => {
    setOpenIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const expandAll = () => {
    setOpenIds(filteredSections.map((s) => s.id));
  };

  const collapseAll = () => {
    setOpenIds([]);
  };

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      {/* Operational Handbook Header & Search */}
      <section className="bg-[#111214] text-white border border-[#F59E0B]/30 rounded-lg p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0">
              <LifeBuoy className="w-5 h-5 text-[#F59E0B]" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#F59E0B] tracking-wide">
                Dragonkite Kenya Ltd · Operational Handbook
              </div>
              <h2 className="text-xl sm:text-2xl font-display font-bold text-white mt-0.5">
                Help &amp; Support
              </h2>
              <p className="text-xs sm:text-sm text-white/75 mt-1 leading-relaxed">
                Everything you need to manage bookings, vehicles, clients and daily operations.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start">
            <button
              type="button"
              onClick={expandAll}
              className="min-h-[38px] px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors"
            >
              Expand All
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="min-h-[38px] px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white/85 whitespace-nowrap shrink-0 transition-colors"
            >
              Collapse All
            </button>
          </div>
        </div>

        {/* Search Toolbar */}
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-white/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search guide: register a client, create a booking, record a payment, return a vehicle, password reset..."
              aria-label="Search Help and Support topics"
              className="w-full h-11 pl-10 pr-24 rounded-md bg-[#181A1F] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/45 focus:border-[#F59E0B] focus:outline-none"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded text-xs font-medium text-[#F59E0B] hover:bg-white/10 whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {QUICK_SEARCH_TOPICS.map((topic) => {
              const active = searchQuery.toLowerCase() === topic.query.toLowerCase();
              return (
                <button
                  key={topic.label}
                  type="button"
                  onClick={() => setSearchQuery(topic.query)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    active
                      ? 'bg-[#D97706] text-white border-[#D97706]'
                      : 'bg-white/5 text-white/75 border-white/15 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {topic.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Accordion Guide Sections */}
      {filteredSections.length === 0 ? (
        <div className="bg-white border border-[#E3E1DC] rounded-lg p-6 text-center space-y-3">
          <div className="w-10 h-10 rounded-lg bg-[#F4F3F0] border border-[#E3E1DC] mx-auto flex items-center justify-center text-[#52555E]">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#111214]">No matching guide topics found</h3>
            <p className="text-xs text-[#6C707A] mt-1">
              Try searching for terms such as &ldquo;booking&rdquo;, &ldquo;payment&rdquo;, &ldquo;inspection&rdquo;, &ldquo;client&rdquo;, or &ldquo;reports&rdquo;.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="min-h-[40px] px-4 py-2 rounded-md bg-[#111214] text-white text-xs font-semibold hover:bg-[#23262B] whitespace-nowrap"
          >
            Show All Sections
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredSections.map((section) => {
            const Icon = section.icon;
            const isOpen = isSearching || openIds.includes(section.id);
            const canUseQuickLink =
              section.quickLink &&
              (!section.quickLink.adminOnly ||
                user.role === 'ADMIN' ||
                user.role === 'PLATFORM_DEVELOPER');

            return (
              <article
                key={section.id}
                className="bg-white border border-[#E3E1DC] rounded-lg overflow-hidden"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`help-panel-${section.id}`}
                  onClick={() => toggleSection(section.id)}
                  className="w-full px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F4F3F0]/60 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-md border flex items-center justify-center shrink-0 mt-0.5 ${
                        isOpen
                          ? 'bg-[#111214] border-[#111214] text-[#F59E0B]'
                          : 'bg-[#F4F3F0] border-[#E3E1DC] text-[#D97706]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#6C707A]">
                        <span className="font-mono-num font-semibold text-[#D97706]">Section {section.number}</span>
                        <span aria-hidden="true">/</span>
                        <span>
                          {section.audience === 'ADMIN'
                            ? 'Administrator Responsibilities'
                            : 'All Operations Staff'}
                        </span>
                      </div>
                      <h3 className="text-sm sm:text-base font-display font-bold text-[#111214] mt-0.5 break-words">
                        {section.title}
                      </h3>
                      <p className="text-xs text-[#52555E] mt-0.5 leading-relaxed break-words">
                        {section.summary}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 w-8 h-8 rounded-md flex items-center justify-center text-[#52555E]">
                    {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </span>
                </button>

                {isOpen && (
                  <div
                    id={`help-panel-${section.id}`}
                    className="px-4 sm:px-5 pb-5 pt-2 border-t border-[#E3E1DC] space-y-4"
                  >
                    <div className="grid grid-cols-1 gap-4">
                      {section.subsections.map((sub) => (
                        <div key={sub.title} className="space-y-2">
                          <h4 className="text-sm font-semibold text-[#111214]">{sub.title}</h4>

                          {sub.paragraphs?.map((para, idx) => (
                            <p key={idx} className="text-xs sm:text-sm text-[#3E434C] leading-relaxed">
                              {para}
                            </p>
                          ))}

                          {sub.codeExample && (
                            <div className="bg-[#F4F3F0] border border-[#E3E1DC] rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs text-[#52555E]">
                                Standard format: <span className="font-mono-num font-semibold text-[#111214]">YYYY-MM-DD HH:mm</span>
                              </div>
                              <code className="font-mono-num text-xs sm:text-sm font-semibold text-[#111214] bg-white border border-[#E3E1DC] px-2.5 py-1 rounded">
                                {sub.codeExample}
                              </code>
                            </div>
                          )}

                          {sub.steps && (
                            <ol className="space-y-2 pt-0.5">
                              {sub.steps.map((step, idx) => (
                                <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-sm text-[#202B33]">
                                  <span className="w-5 h-5 rounded bg-[#111214] text-[#F59E0B] font-mono-num text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                                    {idx + 1}
                                  </span>
                                  <span className="leading-relaxed">{step}</span>
                                </li>
                              ))}
                            </ol>
                          )}

                          {sub.bullets && (
                            <ul className="space-y-1.5 pt-0.5">
                              {sub.bullets.map((bullet, idx) => (
                                <li
                                  key={idx}
                                  className="flex items-start gap-2 text-xs sm:text-sm text-[#202B33] leading-relaxed"
                                >
                                  <span className="text-[#D97706] font-bold mt-0.5 shrink-0">&bull;</span>
                                  <span>{bullet}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>

                    {section.notices?.map((notice) => (
                      <div
                        key={notice.title}
                        className={`rounded-md border p-3.5 space-y-2 ${
                          notice.tone === 'amber'
                            ? 'bg-amber-50/75 border-amber-200 text-amber-950'
                            : 'bg-[#F4F3F0] border-[#E3E1DC] text-[#18191D]'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <AlertCircle
                            className={`w-4 h-4 shrink-0 ${
                              notice.tone === 'amber' ? 'text-[#D97706]' : 'text-[#111214]'
                            }`}
                          />
                          <span>{notice.title}</span>
                        </div>
                        <ul className="space-y-1.5 text-xs sm:text-sm leading-relaxed">
                          {notice.items.map((item, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="font-bold shrink-0">&bull;</span>
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}

                    {canUseQuickLink && section.quickLink && (
                      <div className="pt-2 border-t border-[#E3E1DC] flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => onNavigate(section.quickLink!.tab)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-md border border-[#E3E1DC] bg-[#F4F3F0] hover:bg-[#E3E1DC]/70 text-xs font-semibold text-[#111214] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <span>{section.quickLink.label}</span>
                          <ChevronRight className="w-3.5 h-3.5 text-[#D97706]" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Quick Reference & Contact Administrator Guidance (Zero invented contact data) */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="bg-white border border-[#E3E1DC] rounded-lg p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-display font-bold text-[#111214]">
            <CalendarClock className="w-4 h-4 text-[#D97706] shrink-0" />
            <span>Daily Workflow Quick Reference</span>
          </div>
          <p className="text-xs text-[#52555E] leading-relaxed">
            Follow the standard operational sequence: register the client, confirm the booking or activate collection, log any M-Pesa or bank payment reference for Administrator verification, record the actual return odometer reading, and finish the return inspection before releasing the vehicle.
          </p>
        </div>

        <div className="bg-[#111214] text-white border border-[#F59E0B]/30 rounded-lg p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-display font-bold text-white">
            <BarChart3 className="w-4 h-4 text-[#F59E0B] shrink-0" />
            <span>Contact Administrator</span>
          </div>
          <p className="text-xs text-white/80 leading-relaxed">
            Employees should contact their Dragonkite Kenya Ltd Administrator directly whenever assistance is needed with restricted operations, account activation or password resets, payment verification, identity record updates, or booking schedule and price corrections.
          </p>
        </div>
      </section>
    </div>
  );
}
