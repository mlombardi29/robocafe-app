import type { FormEvent } from "react";
import type { PinDraft } from "../lib/pinReset";
import { Button, Card, Field, inputClass } from "../ui";

export type ManagedPerson = {
  id: string;
  full_name: string;
  goes_by: string;
  role: string;
  active: boolean;
};

export function PeopleCards({
  people,
  draft,
  saved,
  busy,
  onBegin,
  onPin,
  onSave,
  onCancel,
  onUnlock,
  onDeactivate,
}: {
  people: ManagedPerson[];
  draft: PinDraft | null;
  saved: Record<string, string>;
  busy: boolean;
  onBegin: (personId: string) => void;
  onPin: (raw: string) => void;
  onSave: (personId: string) => void;
  onCancel: () => void;
  onUnlock: (personId: string) => void;
  onDeactivate: (personId: string) => void;
}) {
  return (
    <div className="grid gap-3">
      {people.map((person) => {
        const resetting = draft?.personId === person.id;
        const note = resetting ? "" : saved[person.id] ?? "";
        const errorId = `${person.id}-pin-error`;
        return (
          <div key={person.id} data-person={person.id}>
            <Card>
              <p className="text-lg font-semibold">{person.goes_by}</p>
              <p className="text-sm text-stone-600">
                {person.full_name} · {person.role} · {person.active ? "Active" : "Inactive"}
              </p>
              {note ? (
                <p className="mt-3 rounded-2xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900" role="status">
                  {note}
                </p>
              ) : null}
              {resetting && draft ? (
                <form
                  className="mt-3"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    onSave(person.id);
                  }}
                >
                  <Field label={`Temporary PIN for ${person.goes_by} (4 to 6 digits)`}>
                    <input
                      className={inputClass}
                      inputMode="numeric"
                      autoComplete="off"
                      autoFocus
                      aria-invalid={draft.error ? true : undefined}
                      aria-describedby={draft.error ? errorId : undefined}
                      value={draft.pin}
                      disabled={busy}
                      onChange={(event) => onPin(event.target.value)}
                    />
                  </Field>
                  {draft.error ? (
                    <p id={errorId} className="-mt-2 mb-3 text-sm font-medium text-red-700" role="alert">
                      {draft.error}
                    </p>
                  ) : null}
                  <div className="grid grid-cols-2 gap-2">
                    <Button tone="quiet" disabled={busy} onClick={onCancel}>Cancel</Button>
                    <Button type="submit" disabled={busy}>{busy ? "Saving" : "Save PIN"}</Button>
                  </div>
                </form>
              ) : null}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {resetting ? null : (
                  <Button tone="quiet" disabled={busy} onClick={() => onBegin(person.id)}>Reset PIN</Button>
                )}
                <Button tone="quiet" onClick={() => onUnlock(person.id)}>Unlock</Button>
                <Button tone="quiet" onClick={() => onDeactivate(person.id)}>Deactivate</Button>
              </div>
            </Card>
          </div>
        );
      })}
    </div>
  );
}
