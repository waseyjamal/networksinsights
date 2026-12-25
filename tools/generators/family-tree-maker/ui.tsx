import { missingWords } from "@networksinsights/tool-sdk/chart";
import {
  Alert,
  Button,
  ChartButtons,
  ChartView,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Input,
  openDeviceStore,
  PaperFields,
  SavedWorkBar,
  Select,
  Textarea,
  useChartFiles,
  useObjectUrl,
  usePreview,
  useSavedWork,
  WorkerJobError,
} from "@ui";
import { useMemo, useRef, useState } from "react";
import {
  type Added,
  addAlone,
  addChild,
  addParent,
  addPartner,
  addSibling,
  editPerson,
  editTie,
  editUnion,
  emptyFamily,
  type Family,
  fileName,
  type Job,
  type JobResult,
  joinChild,
  joinPartners,
  LIMITS,
  labelOf,
  lookup,
  MOST_GENERATIONS,
  moveChild,
  nameOf,
  type Person,
  partnerIn,
  photoCount,
  type Refused,
  readFamily,
  removePerson,
  type Sex,
  type Tie,
  type UnionKind,
  untie,
  VERSION,
} from "./logic";

// The workspace of Family Tree Maker: start with one person or a GEDCOM file, choose someone in the
// tree, and add their relatives or change what is known about them. worker.ts draws the tree after
// each change. The family is kept in this browser only (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const year = () => new Date().getFullYear();
const draw = async (family: Family) => {
  const result = await client.run({ kind: "preview", family, year: year() });
  return result.kind === "preview" ? result : null;
};
const failure = (caught: unknown, words: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : words;

const TIES: Readonly<Record<Tie, string>> = {
  birth: "By birth",
  adopted: "Adopted",
  foster: "Foster child",
  step: "Stepchild",
};
const KINDS: Readonly<Record<UnionKind, string>> = {
  married: "Married",
  partners: "Partners, not married",
  divorced: "Divorced",
};
const GENERATIONS = Array.from({ length: MOST_GENERATIONS + 1 }, (_, index) => index);

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("family-tree-maker"), []);
  const { work, change, ready, bar } = useSavedWork<Family>({
    store,
    tool: "family-tree-maker",
    version: VERSION,
    empty: emptyFamily,
    read: readFamily,
    fileName: (family) => fileName(family, lookup(family).person(family.center)),
  });
  const [chosen, setChosen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "warning"; lines: string[] } | null>(
    null,
  );
  const [reading, setReading] = useState("");
  const [childOf, setChildOf] = useState("");
  const [relative, setRelative] = useState("");
  const photoInput = useRef<HTMLInputElement>(null);
  const files = useChartFiles();

  const find = useMemo(() => lookup(work), [work]);
  // A card is "5-2": the second place of person 5.
  const person = find.person(chosen === null ? null : Number(chosen.split("-")[0]));
  const preview = usePreview(draw, work.people.length > 0 ? work : null, [work]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;
  const choose = (id: number | null) => {
    setChosen(id === null ? null : `${id}-1`);
    setChildOf("");
    setRelative("");
  };

  const take = (made: Added | Refused) => {
    if ("error" in made) {
      setMessage({ tone: "warning", lines: [made.error] });
      return;
    }
    setMessage(null);
    change(made.family);
    choose(made.id);
  };
  const tie = (made: Family | Refused) => {
    if ("error" in made) setMessage({ tone: "warning", lines: [made.error] });
    else {
      setMessage(null);
      setRelative("");
      change(made);
    }
  };
  const edit = (one: Person, part: Partial<Omit<Person, "id">>, key: string) =>
    change(editPerson(work, one.id, part), `${key}-${one.id}`);

  const openGedcom = async (file: File) => {
    setReading(file.name);
    setMessage(null);
    try {
      const result = await client.run({ kind: "gedcom", file });
      if (result.kind !== "gedcom") return;
      const { people, unions, notes } = result;
      change((now) => ({ ...now, people, unions, center: people[0]?.id ?? null }));
      choose(people[0]?.id ?? null);
      setMessage({
        tone: notes.length > 0 ? "warning" : "info",
        lines: [
          `${people.length.toLocaleString("en")} ${people.length === 1 ? "person" : "people"} read from ${file.name}.`,
          ...notes,
        ],
      });
    } catch (caught) {
      setMessage({
        tone: "warning",
        lines: [`${file.name}: ${failure(caught, "This file could not be read.")}`],
      });
    } finally {
      setReading("");
    }
  };
  const addPhoto = async (id: number, file: File) => {
    try {
      const result = await client.run({ kind: "photo", file });
      if (result.kind === "photo") change((now) => editPerson(now, id, { photo: result.photo }));
      setMessage(null);
    } catch (caught) {
      setMessage({
        tone: "warning",
        lines: [`${file.name}: ${failure(caught, "This photo could not be read.")}`],
      });
    }
  };

  const couples = person ? find.unionsOf(person.id).filter((union) => union.b !== null) : [];
  const parents = person ? find.parentsOf(person.id) : [];
  const [home] = parents;
  const coupleName = (a: number, b: number | null) =>
    b === null ? nameOf(find.person(a)) : `${nameOf(find.person(a))} and ${nameOf(find.person(b))}`;
  const others = person ? work.people.filter((one) => one.id !== person.id) : [];
  const withWhom =
    childOf === "alone"
      ? null
      : (couples.find((union) => String(union.id) === childOf) ?? couples[0]);
  const byId = new Map(work.people.map((one) => [one.id, one]));

  return (
    <>
      <SavedWorkBar id="family-tree-maker-work" what="family tree" state={bar} />
      {work.people.length === 0 && (
        <div className="ni-workspace__actions">
          <Button variant="primary" disabled={!ready} onClick={() => take(addAlone(work))}>
            Start with one person
          </Button>
        </div>
      )}
      {message && (
        <Alert tone={message.tone} id="family-tree-maker-notes">
          {message.lines.map((line) => (
            <span className="block" key={line}>
              {line}
            </span>
          ))}
        </Alert>
      )}

      {shown && work.people.length > 0 && (
        <ChartView
          id="family-tree-maker-chart"
          label={
            shown.shown === work.people.length
              ? `${shown.shown} ${shown.shown === 1 ? "person" : "people"}`
              : `${shown.shown} of ${work.people.length} people`
          }
          hint="Choose a person to change them or add their relatives. The arrow keys go from one to the next."
          src={picture ?? undefined}
          width={shown.width}
          height={shown.height}
          boxes={shown.cards.flatMap((card) => {
            const one = byId.get(card.id);
            return one
              ? [
                  {
                    id: card.key,
                    label: labelOf(one),
                    x: card.x / shown.width,
                    y: card.y / shown.height,
                    width: card.width / shown.width,
                    height: card.height / shown.height,
                  },
                ]
              : [];
          })}
          selectedId={chosen}
          onSelect={(id) => {
            choose(Number(id.split("-")[0]));
            setChosen(id);
          }}
        />
      )}
      {shown && !shown.picture && (
        <Alert tone="info">
          This browser cannot show the picture here, but the PDF will be complete.
        </Alert>
      )}
      {preview.error !== null && (
        <Alert tone="danger" id="family-tree-maker-error">
          {failure(preview.error, "The tree could not be drawn. Try again.")}
        </Alert>
      )}
      {missing && <Alert tone="warning">{missing}</Alert>}

      {work.people.length > 0 && (
        <Select
          id="family-tree-maker-person"
          label="Person to change"
          value={person ? String(person.id) : ""}
          onChange={(event) =>
            choose(event.target.value === "" ? null : Number(event.target.value))
          }
        >
          <option value="">Choose here or in the tree</option>
          {work.people.map((one) => (
            <option key={one.id} value={one.id}>
              {labelOf(one)}
            </option>
          ))}
        </Select>
      )}

      {person && (
        <div className="grid gap-4" id="family-tree-maker-form">
          <div className="grid gap-2">
            <p className="text-sm font-medium" id="family-tree-maker-add">
              {`Add a relative of ${nameOf(person)}`}
            </p>
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would need a legend inside the flex row; the paragraph above names the group */}
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-labelledby="family-tree-maker-add"
            >
              <Button size="sm" onClick={() => take(addParent(work, person.id, "male"))}>
                Father
              </Button>
              <Button size="sm" onClick={() => take(addParent(work, person.id, "female"))}>
                Mother
              </Button>
              <Button size="sm" onClick={() => take(addPartner(work, person.id))}>
                Partner
              </Button>
              <Button
                size="sm"
                onClick={() => take(addChild(work, person.id, withWhom?.id ?? null))}
              >
                Child
              </Button>
              <Button size="sm" onClick={() => take(addSibling(work, person.id))}>
                Brother or sister
              </Button>
              {work.center !== person.id && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => change({ ...work, center: person.id })}
                >
                  Draw the tree around this person
                </Button>
              )}
            </div>
            {couples.length > 0 && (
              <Select
                id="family-tree-maker-child-of"
                label="The other parent of a new child"
                value={childOf || String(couples[0]?.id)}
                onChange={(event) => setChildOf(event.target.value)}
              >
                {couples.map((union) => (
                  <option key={union.id} value={union.id}>
                    {nameOf(find.person(partnerIn(union, person.id)))}
                  </option>
                ))}
                <option value="alone">Not known, or nobody</option>
              </Select>
            )}
          </div>

          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input
              id="family-tree-maker-given"
              label="First and middle names"
              maxLength={LIMITS.name}
              value={person.given}
              onChange={(event) => edit(person, { given: event.target.value }, "given")}
            />
            <Input
              id="family-tree-maker-surname"
              label="Surname"
              hint="For a woman who married, mostly the one she was born with"
              maxLength={LIMITS.name}
              value={person.surname}
              onChange={(event) => edit(person, { surname: event.target.value }, "surname")}
            />
            <Select
              id="family-tree-maker-sex"
              label="Sex"
              value={person.sex}
              onChange={(event) => edit(person, { sex: event.target.value as Sex }, "sex")}
            >
              <option value="other">Other, or not said</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </Select>
            <Input
              id="family-tree-maker-birth"
              label="Born"
              hint="Such as 12 Jan 1950, 1950 or about 1900"
              maxLength={LIMITS.date}
              value={person.birth}
              onChange={(event) => edit(person, { birth: event.target.value }, "birth")}
            />
            <Input
              id="family-tree-maker-place"
              label="Place of birth"
              maxLength={LIMITS.place}
              value={person.birthPlace}
              onChange={(event) => edit(person, { birthPlace: event.target.value }, "place")}
            />
            <div className="grid gap-2">
              <Checkbox
                id="family-tree-maker-died"
                label="Has died"
                checked={person.died}
                onChange={(event) =>
                  edit(
                    person,
                    { died: event.target.checked, ...(event.target.checked ? {} : { death: "" }) },
                    "died",
                  )
                }
              />
              {person.died && (
                <Input
                  id="family-tree-maker-death"
                  label="Died"
                  hint="Empty when nobody knows"
                  maxLength={LIMITS.date}
                  value={person.death}
                  onChange={(event) => edit(person, { death: event.target.value }, "death")}
                />
              )}
            </div>
          </div>
          <Textarea
            id="family-tree-maker-note"
            label="Notes"
            hint="Kept with the person and in the GEDCOM file, not drawn in the tree"
            rows={2}
            maxLength={LIMITS.note}
            value={person.note}
            onChange={(event) => edit(person, { note: event.target.value }, "note")}
          />
          <div className="flex flex-wrap items-center gap-3">
            {person.photo !== "" && (
              <img
                src={person.photo}
                alt={`Portrait of ${nameOf(person)}`}
                width={64}
                height={64}
                className="rounded-md border border-border"
              />
            )}
            <Button
              size="sm"
              disabled={person.photo === "" && photoCount(work) >= LIMITS.photos}
              onClick={() => photoInput.current?.click()}
            >
              {person.photo === "" ? "Add a photo" : "Change the photo"}
            </Button>
            <input
              ref={photoInput}
              id="family-tree-maker-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-label={`Photo of ${nameOf(person)}`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void addPhoto(person.id, file);
              }}
            />
            {person.photo !== "" && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => change(editPerson(work, person.id, { photo: "" }))}
              >
                Remove the photo
              </Button>
            )}
            {photoCount(work) >= LIMITS.photos && (
              <span className="text-sm text-fg-muted">{`A tree holds up to ${LIMITS.photos} photos.`}</span>
            )}
          </div>

          {(couples.length > 0 || parents.length > 0 || others.length > 0) && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">
                Marriages, adoption and ties to people already in the tree
              </summary>
              <div className="grid gap-4 pt-3">
                {couples.map((union) => {
                  const partner = nameOf(find.person(partnerIn(union, person.id)));
                  return (
                    <div className="grid items-end gap-3 sm:grid-cols-3" key={union.id}>
                      <Select
                        id={`family-tree-maker-kind-${union.id}`}
                        label={`With ${partner}`}
                        value={union.kind}
                        onChange={(event) =>
                          change(
                            editUnion(work, union.id, { kind: event.target.value as UnionKind }),
                          )
                        }
                      >
                        {Object.entries(KINDS).map(([kind, words]) => (
                          <option key={kind} value={kind}>
                            {words}
                          </option>
                        ))}
                      </Select>
                      <Input
                        id={`family-tree-maker-date-${union.id}`}
                        label="Date of the wedding"
                        maxLength={LIMITS.date}
                        value={union.date}
                        onChange={(event) =>
                          change(
                            editUnion(work, union.id, { date: event.target.value }),
                            `wedding-${union.id}`,
                          )
                        }
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => change(untie(work, union.id, null))}
                      >
                        {`Untie from ${partner}`}
                      </Button>
                    </div>
                  );
                })}
                {parents.map((union) => (
                  <div className="grid items-end gap-3 sm:grid-cols-3" key={union.id}>
                    <Select
                      id={`family-tree-maker-tie-${union.id}`}
                      label={`Child of ${coupleName(union.a, union.b)}`}
                      value={union.children.find((one) => one.id === person.id)?.tie ?? "birth"}
                      onChange={(event) =>
                        change(editTie(work, union.id, person.id, event.target.value as Tie))
                      }
                    >
                      {Object.entries(TIES).map(([kind, words]) => (
                        <option key={kind} value={kind}>
                          {words}
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => change(untie(work, union.id, person.id))}
                    >
                      Untie from these parents
                    </Button>
                  </div>
                ))}
                {home && home.children.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {([-1, 1] as const).map((by) => {
                      const moved = moveChild(work, person.id, by);
                      return (
                        <Button
                          key={by}
                          size="sm"
                          disabled={!moved}
                          onClick={() => moved && change(moved)}
                        >
                          {by < 0
                            ? "Move left among the children"
                            : "Move right among the children"}
                        </Button>
                      );
                    })}
                  </div>
                )}
                {others.length > 0 && (
                  <div className="grid gap-3">
                    <Select
                      id="family-tree-maker-relative"
                      label={`Someone in the tree to tie to ${nameOf(person)}`}
                      value={relative}
                      onChange={(event) => setRelative(event.target.value)}
                    >
                      <option value="">Choose a person</option>
                      {others.map((one) => (
                        <option key={one.id} value={one.id}>
                          {labelOf(one)}
                        </option>
                      ))}
                    </Select>
                    {relative !== "" && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          onClick={() => tie(joinPartners(work, person.id, Number(relative)))}
                        >
                          Is their partner
                        </Button>
                        {couples.map((union) => (
                          <Button
                            key={union.id}
                            size="sm"
                            onClick={() =>
                              tie(joinChild(work, union.id, Number(relative), "birth"))
                            }
                          >
                            {`Is a child of ${coupleName(union.a, union.b)}`}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </details>
          )}
          <div>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                change(removePerson(work, person.id));
                choose(null);
              }}
            >
              {`Remove ${nameOf(person)} from the tree`}
            </Button>
          </div>
        </div>
      )}

      {work.people.length > 0 && (
        <>
          <Input
            id="family-tree-maker-heading"
            label="Title of the tree"
            placeholder="The Rao family"
            maxLength={LIMITS.heading}
            value={work.heading}
            onChange={(event) => change({ ...work, heading: event.target.value }, "heading")}
          />
          <div className="grid items-start gap-4 sm:grid-cols-3">
            <Select
              id="family-tree-maker-center"
              label="Drawn around"
              value={String(work.center)}
              onChange={(event) => change({ ...work, center: Number(event.target.value) })}
            >
              {work.people.map((one) => (
                <option key={one.id} value={one.id}>
                  {nameOf(one)}
                </option>
              ))}
            </Select>
            <Select
              id="family-tree-maker-up"
              label="Generations above"
              value={String(work.up)}
              onChange={(event) => change({ ...work, up: Number(event.target.value) })}
            >
              {GENERATIONS.map((count) => (
                <option key={count} value={count}>
                  {count === 0 ? "None" : count}
                </option>
              ))}
            </Select>
            <Select
              id="family-tree-maker-down"
              label="Generations below"
              value={String(work.down)}
              onChange={(event) => change({ ...work, down: Number(event.target.value) })}
            >
              {GENERATIONS.map((count) => (
                <option key={count} value={count}>
                  {count === 0 ? "None" : count}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["siblings", "Show brothers and sisters"],
                ["photos", "Show photos"],
                ["places", "Show places of birth"],
                ["hideLiving", "Show only the names of people who may be alive"],
              ] as const
            ).map(([key, label]) => (
              <Checkbox
                key={key}
                id={`family-tree-maker-${key}`}
                label={label}
                checked={work[key]}
                onChange={(event) => change({ ...work, [key]: event.target.checked })}
              />
            ))}
          </div>
          <PaperFields
            id="family-tree-maker"
            paper={work.paper}
            turn={work.turn}
            onPaper={(paper) => change({ ...work, paper })}
            onTurn={(turn) => change({ ...work, turn })}
            chart={shown}
          />
          <ChartButtons
            id="family-tree-maker"
            files={files}
            offers={(["pdf", "png", "write"] as const).map((kind) => ({
              label: { pdf: "Download PDF", png: "Download PNG", write: "Download GEDCOM" }[kind],
              make: async (options) => {
                const name = fileName(work, find.person(work.center));
                const result = await client.run({ kind, family: work, year: year() }, options);
                switch (result.kind) {
                  case "pdf":
                    return {
                      data: result.bytes,
                      name: `${name}.pdf`,
                      words: "The tree is saved on one page.",
                    };
                  case "png":
                    return {
                      data: result.picture,
                      name: `${name}.png`,
                      words: "The picture is saved.",
                    };
                  case "write":
                    return {
                      data: new Blob([result.text], { type: "text/plain;charset=utf-8" }),
                      name: `${name}.ged`,
                      words: `All ${work.people.length.toLocaleString("en")} people are in the file, without photos. Other family tree programs can open it.`,
                    };
                  default:
                    throw new Error(result.kind);
                }
              },
            }))}
          />
        </>
      )}

      <details open={ready && work.people.length === 0}>
        <summary className="cursor-pointer font-medium">Open a GEDCOM file</summary>
        <div className="grid gap-3 pt-3">
          <Dropzone
            id="family-tree-maker-gedcom"
            accept=".ged,.gedcom"
            multiple={false}
            title="Choose a GEDCOM file from another program"
            hint={
              work.people.length > 0
                ? "It takes the place of the tree above. Undo brings that back."
                : ".ged, up to 20 MB"
            }
            onFiles={(picked) => picked[0] && void openGedcom(picked[0])}
          />
          {reading && (
            <p className="text-sm text-fg-muted" role="status">
              Reading {reading}…
            </p>
          )}
        </div>
      </details>
    </>
  );
}
