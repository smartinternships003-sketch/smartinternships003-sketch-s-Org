import React from 'react';
import { TICKET_STATUS_META } from '../../lib/tickets';
import type { TicketStatus } from '../../types';

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  const meta = TICKET_STATUS_META[status] ?? TICKET_STATUS_META.pending;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}
