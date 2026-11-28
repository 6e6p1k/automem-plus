// hooks/card-form.tsx: Edit and Delete on a card, the same under a tool row and in the viewer.

import type {
  BoxProps,
  ButtonProps,
  ElementConstructor,
  EngineInterface,
  InputProps,
  RenderElement,
  SelectProps,
  TextProps,
} from "claude-code";
import type { NoteCard } from "../types";
import { addToContext, changeNote, closeEditing, deleteNote, startEditing } from "./actions";
import { TYPES, type NoteChange } from "./card-type";
import { box, text } from "./tw";

export type FormUi = {
  Box: ElementConstructor<BoxProps>;
  Text: ElementConstructor<TextProps>;
  Button: ElementConstructor<ButtonProps>;
  Input: ElementConstructor<InputProps>;
  Select: ElementConstructor<SelectProps>;
};

type Draft = { description?: string; body?: string; type?: string };

// What the user has typed into the one open form, by the row it's open on; cleared whenever a form opens
// or closes.
const drafts = new Map<string, Draft>();

export type CardActions = { actions?: RenderElement; footer?: RenderElement };

// The Edit and Delete buttons for a card, and the form or the confirm under it when one is open on this
// row. `rowId` names the row (a tool call's id, or the viewer's note), `mode` what's open on it.
export function cardActions(
  $: EngineInterface,
  ui: FormUi,
  rowId: string,
  path: string,
  card: NoteCard,
  mode: "edit" | "confirm-delete" | undefined,
): CardActions {
  const { Box, Text, Button, Input, Select } = ui;
  const key = (name: string) => `${name}:${rowId}`;

  const setDraft = (field: keyof Draft, value: string) => drafts.set(rowId, { ...drafts.get(rowId), [field]: value });
  const save = () => {
    const draft = drafts.get(rowId) ?? {};
    const changed = (field: keyof Draft) =>
      draft[field] !== undefined && draft[field] !== (card[field] ?? "") ? draft[field] : undefined;
    const change: NoteChange = { description: changed("description"), body: changed("body"), type: changed("type") };
    void changeNote($, path, card, change).then((saved) => {
      if (saved) drafts.delete(rowId);
    });
  };
  const close = () => {
    drafts.clear();
    void closeEditing($);
  };
  const open = (opening: "edit" | "confirm-delete") => {
    drafts.clear();
    void startEditing($, rowId, path, opening);
  };

  const field = (label: string, name: "description" | "body", rows: number): RenderElement => (
    <Box {...box("flex-col gap-xs")}>
      <Text {...text("dim text-caption")}>{label}</Text>
      <Input
        key={key(name)}
        value={card[name]}
        rows={rows}
        submitLabel="↵"
        onInput={(value) => setDraft(name, value)}
        onSubmit={(value) => {
          setDraft(name, value);
          save();
        }}
      />
    </Box>
  );

  const editForm = (): RenderElement => (
    <Box {...box("flex-col gap-md")}>
      {field("Description (the line MEMORY.md and the card lead with)", "description", 2)}
      {card.kind === "note" ? (
        <Select
          key={key("type")}
          label="Type"
          value={card.type && (TYPES as readonly string[]).includes(card.type) ? card.type : undefined}
          options={TYPES.map((t) => ({ value: t, label: t }))}
          onSelect={(value) => setDraft("type", value)}
        />
      ) : null}
      {field("Body", "body", card.kind === "handoff" ? 10 : 5)}
      <Box {...box("justify-between items-center")}>
        <Button key={key("done")} label="Done" variant="secondary" onPress={close} />
        <Button key={key("save")} label="Save" variant="primary" onPress={save} />
      </Box>
    </Box>
  );

  const confirmDelete = (): RenderElement => (
    <Box {...box("justify-between items-center gap-md")}>
      <Text {...text("text-error text-footnote")}>Delete this note and its MEMORY.md line?</Text>
      <Box {...box("gap-sm items-center")}>
        <Button key={key("cancel")} label="Cancel" variant="secondary" onPress={close} />
        <Button key={key("really-delete")} label="Delete" variant="primary" onPress={() => deleteNote($, path, card)} />
      </Box>
    </Box>
  );

  if (mode !== undefined) return { footer: mode === "edit" ? editForm() : confirmDelete() };
  return {
    actions: (
      <Box {...box("gap-sm items-center")}>
        <Button key={key("attach")} label="Add to context" variant="secondary" onPress={() => addToContext($, path)} />
        <Button key={key("edit")} label="Edit" variant="secondary" onPress={() => open("edit")} />
        <Button key={key("delete")} label="Delete" variant="secondary" onPress={() => open("confirm-delete")} />
      </Box>
    ),
  };
}
