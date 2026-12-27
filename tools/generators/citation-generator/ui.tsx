import { Alert, Button, Checkbox, Input, lookUp, Select, saveFile, Textarea } from "@ui";
import { type FormEvent, useMemo, useRef, useState } from "react";
import {
  cite,
  EMPTY_SOURCE,
  type Entry,
  FIELDS,
  hasDay,
  hasEditors,
  hasMonth,
  hasPlace,
  LIMITS,
  LIST_NAMES,
  listHtml,
  listRtf,
  listText,
  MONTHS,
  makeList,
  plainText,
  queryUrl,
  readAnswer,
  readQuery,
  SOURCE_TYPES,
  type Source,
  type SourceType,
  type Span,
  STYLE_NAMES,
  STYLES,
  type Style,
  sentenceCase,
  spansHtml,
  TYPE_NAMES,
  withoutComma,
} from "./logic";

// The workspace of Citation Generator: a form for one source, its citation as it is typed, and the list.
// Only the look-up leaves the device: a DOI goes to Crossref, an ISBN to Open Library (ADR 0093).

const ID = "citation-generator";
/** Not `${ID}-title`: that is the id of the page's own heading. */
const TITLE_ID = `${ID}-source-title`;
const TIMEOUT_MS = 15_000;

/** Puts text with italics on the clipboard, or plain text where a browser allows only that. */
async function copyRich(html: string, text: string): Promise<string> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return "Copied, with its italics.";
    }
  } catch {
    // Not allowed for rich text: plain text may be.
  }
  try {
    await navigator.clipboard.writeText(text);
    return "Copied without italics: this browser copies only plain text.";
  } catch {
    return "The browser did not allow copying. Select the text and copy it yourself.";
  }
}

function Rich({ spans }: { spans: readonly Span[] }) {
  return (
    <>
      {spans.map(({ text, italic }, index) =>
        italic ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one line, always drawn together
          <i key={index}>{text}</i>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one line, always drawn together
          <span key={index}>{text}</span>
        ),
      )}
    </>
  );
}

export default function ToolUi() {
  const [style, setStyle] = useState<Style>("apa");
  const [source, setSource] = useState<Source>(EMPTY_SOURCE);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [found, setFound] = useState("");
  const [message, setMessage] = useState("");
  const nextId = useRef(1);
  const asked = useRef<AbortController | null>(null);

  const set = (change: Partial<Source>) => setSource((now) => ({ ...now, ...change }));
  const list = useMemo(() => makeList(entries, style), [entries, style]);
  const citation = useMemo(() => cite(source, style), [source, style]);
  const ready =
    source.title.trim() !== "" && (source.type !== "chapter" || source.container.trim() !== "");
  const whole = withoutComma(source.authors);
  const recased = sentenceCase(source.title);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    setFound("");
    const wanted = readQuery(query);
    if (!wanted) {
      setLookupError(
        "This is neither a DOI, such as 10.1038/nature12373, nor an ISBN with a correct last digit.",
      );
      return;
    }
    setLookupError("");
    asked.current?.abort();
    const controller = new AbortController();
    asked.current = controller;
    setAsking(true);
    const service = wanted.kind === "doi" ? "Crossref" : "Open Library";
    try {
      const answer = await lookUp(queryUrl(wanted), {
        signal: controller.signal,
        timeoutMs: TIMEOUT_MS,
      });
      const result = answer === null ? null : readAnswer(wanted, answer);
      if (result) {
        setSource(result);
        setFound(`Filled in from ${service}. Check each field against the source itself.`);
      } else
        setLookupError(
          `${service} has no record of this ${wanted.kind === "doi" ? "DOI. Some, such as those of datasets, are registered elsewhere" : "ISBN"}. Fill in the fields by hand.`,
        );
    } catch {
      if (asked.current === controller)
        setLookupError(
          `${service} did not answer. Try again later, or fill in the fields by hand.`,
        );
    } finally {
      if (asked.current === controller) setAsking(false);
    }
  };

  const save = () => {
    if (editing === null) setEntries((now) => [...now, { id: nextId.current++, source }]);
    else
      setEntries((now) =>
        now.map((entry) => (entry.id === editing ? { ...entry, source } : entry)),
      );
    setMessage(editing === null ? "Added to the list." : "Changes saved.");
    clear();
  };
  const clear = () => {
    setSource((now) => ({ ...EMPTY_SOURCE, type: now.type }));
    setEditing(null);
    setQuery("");
    setFound("");
    setLookupError("");
  };
  const edit = (entry: Entry) => {
    setSource(entry.source);
    setEditing(entry.id);
    setMessage("");
    document.getElementById(TITLE_ID)?.focus();
  };
  const remove = (id: number) => {
    setEntries((now) => now.filter((entry) => entry.id !== id));
    if (editing === id) clear();
    setMessage("Removed from the list.");
  };

  return (
    <>
      <Select
        id={`${ID}-style`}
        label="Citation style"
        value={style}
        onChange={(event) => setStyle(event.target.value as Style)}
      >
        {STYLES.map((each) => (
          <option key={each} value={each}>
            {STYLE_NAMES[each]}
          </option>
        ))}
      </Select>

      <form className="grid gap-3" onSubmit={(event) => void search(event)}>
        <Input
          id={`${ID}-query`}
          label="DOI or ISBN (optional)"
          hint="Look up sends a DOI to Crossref or an ISBN to Open Library. Nothing else you type here leaves this page."
          error={lookupError || undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="ni-workspace__actions">
          <Button type="submit" loading={asking} disabled={query.trim() === ""}>
            Look up
          </Button>
        </div>
        {found && (
          <p className="text-sm text-fg-muted" role="status" id={`${ID}-found`}>
            {found}
          </p>
        )}
      </form>

      <SourceForm source={source} style={style} set={set} />
      {recased !== source.title.trim() && (style === "apa" || style === "harvard") && (
        <div className="grid gap-2">
          <p className="text-sm text-fg-muted">
            {STYLE_NAMES[style].split(",")[0]?.replace(" (Cite Them Right)", "")} writes titles like
            sentences. The button cannot know names, so check their capitals afterwards.
          </p>
          <div className="ni-workspace__actions">
            <Button size="sm" onClick={() => set({ title: recased })}>
              Use small letters in the title
            </Button>
          </div>
        </div>
      )}
      {whole.length > 0 && (
        <p className="text-sm text-fg-muted" id={`${ID}-comma`}>
          With no comma, a name is kept whole, as for an organisation: {whole.join("; ")}. For a
          person write the family name first: Smith, John.
        </p>
      )}

      {ready ? (
        <section
          aria-labelledby={`${ID}-result`}
          className="grid gap-3 rounded-xl border border-border p-4"
        >
          <h3 id={`${ID}-result`} className="text-lg">
            Your citation
          </h3>
          <p id={`${ID}-reference`} className="break-words">
            <Rich spans={citation.reference} />
          </p>
          <dl className="grid gap-2 text-sm">
            {citation.inText.map(({ label, spans }) => (
              <div key={label}>
                <dt className="text-fg-muted">{label}</dt>
                <dd className="break-words">
                  <Rich spans={spans} />
                </dd>
              </div>
            ))}
          </dl>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              disabled={editing === null && entries.length >= LIMITS.maxSources}
              onClick={save}
            >
              {editing === null ? "Add to list" : "Save changes"}
            </Button>
            <Button
              onClick={() =>
                void copyRich(spansHtml(citation.reference), plainText(citation.reference)).then(
                  setMessage,
                )
              }
            >
              Copy reference
            </Button>
            <Button variant="ghost" onClick={clear}>
              Clear form
            </Button>
          </div>
        </section>
      ) : (
        <p className="text-sm text-fg-muted" id={`${ID}-empty`}>
          {source.type === "chapter"
            ? "Enter the title of the chapter and of its book to see the citation."
            : "Enter a title to see the citation."}
        </p>
      )}
      {message && (
        <p className="text-sm text-fg-muted" role="status" id={`${ID}-message`}>
          {message}
        </p>
      )}

      {list.length > 0 && (
        <section aria-labelledby={`${ID}-list-title`} className="grid gap-4">
          <h3 id={`${ID}-list-title`} className="text-lg">
            {LIST_NAMES[style]} ({list.length})
          </h3>
          <ol className="grid gap-4" id={`${ID}-list`}>
            {list.map((entry) => (
              <li key={entry.id} className="grid gap-2 rounded-xl border border-border p-4">
                <p className="break-words">
                  <Rich spans={entry.citation.reference} />
                </p>
                <p className="break-words text-sm text-fg-muted">
                  {entry.citation.inText[0]?.label}:{" "}
                  <Rich spans={entry.citation.inText[0]?.spans ?? []} />
                </p>
                <div className="ni-workspace__actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${entry.source.title}`}
                    onClick={() => edit(entry)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${entry.source.title}`}
                    onClick={() => remove(entry.id)}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          {entries.length >= LIMITS.maxSources && (
            <Alert tone="info" title="The list is full">
              A list holds {LIMITS.maxSources} sources. Download this one and start another.
            </Alert>
          )}
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              onClick={() => void copyRich(listHtml(list), listText(list)).then(setMessage)}
            >
              Copy list
            </Button>
            <Button
              onClick={() =>
                saveFile(
                  new Blob([listRtf(list, style)], { type: "application/rtf" }),
                  `${LIST_NAMES[style].toLowerCase().replace(/ /g, "-")}.rtf`,
                  { type: "application/rtf", extension: "rtf" },
                )
              }
            >
              Download for Word
            </Button>
          </div>
          <p className="text-sm text-fg-muted">
            The list is gone when you close this page, so copy or download it first.
          </p>
        </section>
      )}
    </>
  );
}

function SourceForm({
  source,
  style,
  set,
}: {
  source: Source;
  style: Style;
  set: (change: Partial<Source>) => void;
}) {
  const { type } = source;
  const [place, setPlace] = useState(false);
  const text = (
    field: keyof Source,
    label: string,
    more: { hint?: string; numeric?: boolean } = {},
  ) => (
    <Input
      key={field}
      id={field === "title" ? TITLE_ID : `${ID}-${field}`}
      label={label}
      hint={more.hint}
      inputMode={more.numeric ? "numeric" : undefined}
      autoComplete="off"
      maxLength={LIMITS.maxField}
      value={source[field]}
      onChange={(event) => set({ [field]: event.target.value })}
    />
  );
  return (
    <div className="grid gap-4">
      <Select
        id={`${ID}-type`}
        label="Kind of source"
        value={type}
        onChange={(event) => set({ type: event.target.value as SourceType })}
      >
        {SOURCE_TYPES.map((each) => (
          <option key={each} value={each}>
            {TYPE_NAMES[each]}
          </option>
        ))}
      </Select>
      {text("title", type === "chapter" ? "Title of the chapter" : "Title")}
      <Textarea
        id={`${ID}-authors`}
        label={type === "video" ? "Who uploaded it" : "Authors"}
        hint="One per line, family name first: Smith, John. An organisation goes in as it is: World Bank."
        rows={2}
        maxLength={LIMITS.maxField * 10}
        value={source.authors}
        onChange={(event) => set({ authors: event.target.value })}
      />
      {hasEditors(type) && (
        <Textarea
          id={`${ID}-editors`}
          label="Editors"
          hint={
            type === "book"
              ? "Only for an edited book with no author, one per line."
              : "One per line, family name first."
          }
          rows={2}
          maxLength={LIMITS.maxField * 10}
          value={source.editors}
          onChange={(event) => set({ editors: event.target.value })}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {text("year", "Year", { numeric: true })}
        {hasMonth(type) && (
          <Select
            id={`${ID}-month`}
            label="Month"
            value={source.month}
            onChange={(event) => set({ month: event.target.value })}
          >
            <option value="">None</option>
            {MONTHS.map((month, index) => (
              <option key={month} value={String(index + 1)}>
                {month}
              </option>
            ))}
          </Select>
        )}
        {hasDay(type) && text("day", "Day", { numeric: true })}
        {FIELDS[type].map(([field, label]) => text(field, label))}
        {type === "thesis" && (
          <Select
            id={`${ID}-thesis`}
            label="Degree"
            value={source.thesis}
            onChange={(event) => set({ thesis: event.target.value as Source["thesis"] })}
          >
            <option value="doctoral">Doctorate</option>
            <option value="masters">Master’s</option>
          </Select>
        )}
        {type !== "website" && type !== "video" && text("doi", "DOI")}
        {text(
          "url",
          type === "website" || type === "video" ? "Web address" : "Web address (if read online)",
        )}
        <Input
          id={`${ID}-accessed`}
          label="Date you read it online"
          type="date"
          value={source.accessed}
          onChange={(event) => set({ accessed: event.target.value })}
        />
        {text("cited", "Page you quote", {
          hint: "For the citation in your text, such as 12 or 12-14.",
        })}
      </div>
      {style === "harvard" && hasPlace(type) && (
        <>
          <Checkbox
            label="My university still uses the 12th edition, with a place of publication"
            checked={place || source.place !== ""}
            onChange={(event) => {
              setPlace(event.target.checked);
              if (!event.target.checked) set({ place: "" });
            }}
          />
          {(place || source.place !== "") && text("place", "Place of publication")}
        </>
      )}
    </div>
  );
}
