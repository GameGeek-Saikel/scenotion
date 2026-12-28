import { useEffect, useRef, useState } from "preact/hooks";
import { queueInspectorEdit } from "./studio";
import { editScope } from "./compare";

type Fields = Partial<Record<string, string>>;

export function useInspectorAutosave(write: (fields: Fields, scope: ReturnType<typeof editScope>) => Promise<void>) {
  const key = useRef(Symbol());
  const draft = useRef<Fields>({});
  const validDraft = useRef<Fields>({});
  const [values, setValues] = useState<Fields>({});
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return {
    value: (name: string, fallback: string | number = "") => values[name] ?? String(fallback),
    onInput(event: Event) {
      const field = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (!field.name) return;
      const form = field.form;
      const next = { ...draft.current, [field.name]: field.value };
      draft.current = next;
      setValues(next);
      if (form?.matches(":invalid")) return;
      validDraft.current = next;
      const scope = editScope();
      queueInspectorEdit(key.current, async () => {
        const pending = validDraft.current;
        if (!Object.keys(pending).length) return;
        await write(pending, scope);
        const active = form?.ownerDocument.activeElement as HTMLInputElement | null;
        const editing = active?.form === form ? active?.name : undefined;
        const remaining = (values: Fields, keep?: string) =>
          Object.fromEntries(
            Object.entries(values).filter(([name, value]) => name === keep || pending[name] !== value),
          );
        validDraft.current = remaining(validDraft.current);
        draft.current = remaining(draft.current, editing);
        if (mounted.current) setValues(draft.current);
      });
    },
    onFocusOut(event: FocusEvent) {
      const field = event.target as HTMLInputElement;
      if (!field.name || validDraft.current[field.name] !== undefined) return;
      const { [field.name]: value, ...next } = draft.current;
      if (value === undefined) return;
      draft.current = next;
      setValues(next);
    },
    onSubmit(event: Event) {
      event.preventDefault();
    },
  };
}
