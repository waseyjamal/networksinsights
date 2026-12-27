import {
  CUSTOM_SHEET,
  type LayoutField,
  labelSheets,
  MAX_NUDGE,
  SHEET_PAPERS,
  type SheetChoice,
  type SheetPaper,
} from "@networksinsights/tool-sdk/label-sheets";
import { useMemo } from "react";
import { Input } from "./Input";
import { Select } from "./Select";

// Which sheet of labels to print on (ADR 0092): a listed one or typed measurements, the label to
// start at on a sheet already used, and a shift for a printer that feeds paper a little off. The
// rules are in label-sheets.ts: `firstChoice`, `resolveSheet`, `testPage`.

const FIELDS: readonly [LayoutField, string][] = [
  ["columns", "Columns"],
  ["rows", "Rows"],
  ["width", "Label width (mm)"],
  ["height", "Label height (mm)"],
  ["left", "Left margin (mm)"],
  ["top", "Top margin (mm)"],
  ["pitchX", "From column to column (mm)"],
  ["pitchY", "From row to row (mm)"],
];

export interface LabelSheetFieldsProps {
  /** Prefix of the ids: -sheet, -paper, -columns …, -start, -shift-x, -shift-y. */
  id: string;
  value: SheetChoice;
  onChange: (value: SheetChoice) => void;
  className?: string | undefined;
}

export function LabelSheetFields({ id, value, onChange, className }: LabelSheetFieldsProps) {
  const sheets = useMemo(labelSheets, []);
  const set = (change: Partial<SheetChoice>) => onChange({ ...value, ...change });
  const group = (paper: SheetPaper) => (
    <optgroup label={`${SHEET_PAPERS[paper].label} paper`}>
      {sheets
        .filter((sheet) => sheet.paper === paper)
        .map((sheet) => (
          <option key={sheet.id} value={sheet.id}>
            {sheet.label}
          </option>
        ))}
    </optgroup>
  );
  return (
    <div className={className ?? "grid gap-4"}>
      <Select
        id={`${id}-sheet`}
        label="Label sheet"
        hint="Compare the size and the count with the pack. The numbers are products each sheet fits."
        value={value.id}
        onChange={(event) => set({ id: event.target.value, start: "1" })}
      >
        {group("a4")}
        {group("letter")}
        <option value={CUSTOM_SHEET}>Another sheet: type its measurements</option>
      </Select>
      {value.id === CUSTOM_SHEET && (
        <div className="grid grid-cols-2 items-end gap-4 sm:grid-cols-4">
          <Select
            id={`${id}-paper`}
            label="Paper"
            value={value.paper}
            onChange={(event) => set({ paper: event.target.value as SheetPaper })}
          >
            {(Object.keys(SHEET_PAPERS) as SheetPaper[]).map((paper) => (
              <option key={paper} value={paper}>
                {SHEET_PAPERS[paper].label}
              </option>
            ))}
          </Select>
          {FIELDS.map(([field, label]) => (
            <Input
              key={field}
              id={`${id}-${field.toLowerCase()}`}
              label={label}
              inputMode="decimal"
              value={value.custom[field]}
              onChange={(event) =>
                set({ custom: { ...value.custom, [field]: event.target.value } })
              }
            />
          ))}
        </div>
      )}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Input
          id={`${id}-start`}
          label="Start at label"
          hint="Counted along the rows from the top left"
          inputMode="numeric"
          value={value.start}
          onChange={(event) => set({ start: event.target.value })}
        />
        <Input
          id={`${id}-shift-x`}
          label="Shift right (mm)"
          hint={`From -${MAX_NUDGE} to ${MAX_NUDGE}; less than 0 shifts left`}
          inputMode="text"
          value={value.nudgeX}
          onChange={(event) => set({ nudgeX: event.target.value })}
        />
        <Input
          id={`${id}-shift-y`}
          label="Shift down (mm)"
          hint={`From -${MAX_NUDGE} to ${MAX_NUDGE}; less than 0 shifts up`}
          inputMode="text"
          value={value.nudgeY}
          onChange={(event) => set({ nudgeY: event.target.value })}
        />
      </div>
    </div>
  );
}
