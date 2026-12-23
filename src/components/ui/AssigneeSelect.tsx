import React, { useMemo } from 'react';
import { assignableUsers, assigneeFields, assigneeName, userLabel, type Assignee } from '../../services/assignees';

const LEGACY = '__legacy';

/** Pick a real app user for a task. onChange gets the fields to store (assignedUserId and assignedUser). */
export function AssigneeSelect({ value, websiteId, onChange, className, id, ariaLabel, disabled }: { value: Assignee; websiteId?: string; onChange: (v: Assignee) => void; className?: string; id?: string; ariaLabel?: string; disabled?: boolean }) {
  const users = useMemo(() => assignableUsers(websiteId), [websiteId]);
  const name = assigneeName(value);
  const known = !!value.assignedUserId && users.some(u => u.id === value.assignedUserId);
  // A name typed before users could be picked, or a user who no longer has access: keep it as an option.
  const legacy = !known && !!name;
  const sel = known ? value.assignedUserId! : legacy ? LEGACY : '';
  return (
    <select id={id} aria-label={ariaLabel || 'Assigned to'} disabled={disabled} value={sel} onClick={e => e.stopPropagation()} onChange={e => { const v = e.target.value; if (v !== LEGACY) onChange(assigneeFields(v)); }} className={className}>
      <option value="">Unassigned</option>
      {legacy && <option value={LEGACY}>{name}</option>}
      {users.map(u => <option key={u.id} value={u.id}>{userLabel(u)}{u.title ? ` (${u.title})` : ''}</option>)}
    </select>
  );
}
