import {
  type BackdropChoice,
  CORNERS,
  GRADIENTS,
  MAX_TITLE,
  PADDINGS,
  RATIOS,
  SHADOWS,
  WINDOWS,
} from "@networksinsights/tool-sdk/backdrop";
import { Checkbox } from "./Checkbox";
import { Input } from "./Input";
import { Select } from "./Select";

// The choices of a background and a window frame around a picture (ADR 0099), for the tools that draw
// with `@networksinsights/tool-sdk/backdrop`.

export interface BackdropFieldsProps {
  /** Prefix of the ids of the fields. */
  id: string;
  value: BackdropChoice;
  onChange: (value: BackdropChoice) => void;
  /** Offers the colours of the picture itself. */
  fromPicture?: boolean;
}

const options = (from: Readonly<Record<string, string | { label: string }>>) =>
  Object.entries(from).map(([key, entry]) => (
    <option key={key} value={key}>
      {typeof entry === "string" ? entry : entry.label}
    </option>
  ));

export function BackdropFields({ id, value, onChange, fromPicture = false }: BackdropFieldsProps) {
  const choose =
    <Key extends keyof BackdropChoice>(key: Key) =>
    (event: { target: { value: string } }) =>
      onChange({ ...value, [key]: event.target.value as BackdropChoice[Key] });
  return (
    <div className="grid items-start gap-4 sm:grid-cols-3">
      <Select
        id={`${id}-background`}
        label="Background"
        value={value.background}
        onChange={choose("background")}
      >
        {options(GRADIENTS)}
        {fromPicture && <option value="picture">Colours of the picture</option>}
        <option value="color">One colour</option>
        <option value="none">None, see-through</option>
      </Select>
      {value.background === "color" && (
        <Input
          id={`${id}-color`}
          label="Background colour"
          type="color"
          className="h-11 w-full cursor-pointer"
          value={value.color}
          onChange={choose("color")}
        />
      )}
      <Select
        id={`${id}-padding`}
        label="Space around"
        value={value.padding}
        onChange={choose("padding")}
      >
        {options(PADDINGS)}
      </Select>
      <Select id={`${id}-ratio`} label="Shape" value={value.ratio} onChange={choose("ratio")}>
        {options(RATIOS)}
      </Select>
      <Select id={`${id}-window`} label="Frame" value={value.window} onChange={choose("window")}>
        {options(WINDOWS)}
      </Select>
      <Select
        id={`${id}-corners`}
        label="Corners"
        value={value.corners}
        onChange={choose("corners")}
      >
        {options(CORNERS)}
      </Select>
      <Select id={`${id}-shadow`} label="Shadow" value={value.shadow} onChange={choose("shadow")}>
        {options(SHADOWS)}
      </Select>
      {value.window !== "none" && (
        <>
          <Input
            id={`${id}-words`}
            label={value.window === "browser" ? "Address in the frame" : "Title in the frame"}
            maxLength={MAX_TITLE}
            value={value.title}
            onChange={choose("title")}
          />
          <Checkbox
            label="Dark frame"
            checked={value.dark}
            onChange={(event) => onChange({ ...value, dark: event.target.checked })}
          />
        </>
      )}
    </div>
  );
}
