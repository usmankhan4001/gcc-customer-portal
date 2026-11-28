import type { Note } from './useStaffAction';

export function StatusNote({ note }: { note: Note }) {
  if (!note) return null;
  return (
    <p className={note.ok ? 'admin-form-note' : 'admin-text-error'} role={note.ok ? 'status' : 'alert'}>
      {note.text}
    </p>
  );
}
