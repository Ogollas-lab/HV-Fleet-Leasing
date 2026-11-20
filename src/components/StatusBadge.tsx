import { VEHICLE_STATUS_LABEL, getStatusStyle, humanizeCode } from '../utils/format';
import type { VehicleStatus } from '../types';

interface StatusBadgeProps {
  status: string;
  label?: string;
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const display =
    label ||
    (status in VEHICLE_STATUS_LABEL
      ? VEHICLE_STATUS_LABEL[status as VehicleStatus]
      : humanizeCode(status));

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0 ${getStatusStyle(status)}`}
    >
      {display}
    </span>
  );
}
