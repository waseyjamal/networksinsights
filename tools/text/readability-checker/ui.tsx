import { Alert, Button, DataTable, MatchText, StatGrid, Textarea } from "@ui";
import { useEffect, useState } from "react";
import {
  easeBand,
  type FormulaId,
  gradeWords,
  LIMITS,
  LONG_SENTENCE,
  notLatin,
  type Report,
  run,
  SMOG_SENTENCES,
  STEADY_WORDS,
  segments,
  VERY_LONG_SENTENCE,
} from "./logic";

// The workspace of Readability Checker: a text box, and the scores as the visitor types. A long text
// waits for a pause in the typing, so the box never lags. Nothing is sent anywhere.

/** Texts up to this many characters are scored on every change. */
const AT_ONCE = 10_000;
const PAUSE_MS = 250;

const number = new Intl.NumberFormat("en-US");
const decimal = (value: number) => value.toFixed(1);

const FORMULAS: ReadonlyArray<{ id: FormulaId; name: string; from: string }> = [
  {
    id: "fleschKincaid",
    name: "Flesch-Kincaid Grade",
    from: "Words per sentence, syllables per word",
  },
  { id: "gunningFog", name: "Gunning Fog Index", from: "Words per sentence, share of hard words" },
  { id: "smog", name: "SMOG", from: "Words of three syllables or more" },
  {
    id: "colemanLiau",
    name: "Coleman-Liau Index",
    from: "Letters per word, sentences per 100 words",
  },
  { id: "ari", name: "Automated Readability Index", from: "Letters per word, words per sentence" },
];

export default function ToolUi() {
  const [text, setText] = useState("");
  const [report, setReport] = useState<Report | null>(null);

  useEffect(() => {
    if (text.length <= AT_ONCE) {
      setReport(run({ text }));
      return;
    }
    const timer = setTimeout(() => setReport(run({ text })), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const foreign = notLatin(text.slice(0, 5000));

  return (
    <>
      <Textarea
        id="readability-checker-text"
        label="Your text"
        hint={`English text, up to ${number.format(LIMITS.maxCharacters)} characters. The scores update as you type.`}
        rows={10}
        maxLength={LIMITS.maxCharacters}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="ni-workspace__actions">
        <Button variant="ghost" size="sm" disabled={text === ""} onClick={() => setText("")}>
          Clear text
        </Button>
      </div>
      {foreign && (
        <Alert tone="warning" title="This does not look like English">
          The formulas were worked out for English. For another language the scores mean nothing, so
          they are not shown.
        </Alert>
      )}
      {!foreign && report && <Results report={report} />}
    </>
  );
}

function Results({ report }: { report: Report }) {
  const { counts } = report;
  return (
    <section aria-labelledby="readability-checker-results" className="grid gap-5">
      <h3 id="readability-checker-results" className="text-lg">
        Scores
      </h3>
      <StatGrid
        items={[
          { id: "ease", label: "Flesch Reading Ease", value: decimal(report.readingEase) },
          { id: "grade", label: "Grade level", value: decimal(report.grade) },
          {
            id: "sentence",
            label: "Words per sentence",
            value: decimal(counts.words / counts.sentences),
          },
          {
            id: "hard",
            label: "Hard words",
            value: `${decimal((100 * counts.hardWords) / counts.words)}%`,
          },
        ]}
      />
      <p id="readability-checker-summary">
        <strong>{easeBand(report.readingEase)}.</strong> {gradeWords(report.grade)}. The grade level
        is the middle one of the five below.
      </p>
      {counts.words < STEADY_WORDS && (
        <p className="text-sm text-fg-muted" id="readability-checker-short">
          {counts.words} {counts.words === 1 ? "word is" : "words are"} too few for steady scores.
          Paste at least {STEADY_WORDS}.
        </p>
      )}
      <DataTable
        id="readability-checker-table"
        label="Grade level by formula"
        columns={["Formula", "Grade", "Worked out from"]}
        align={["start", "end", "start"]}
        rows={FORMULAS.map(({ id, name, from }) => [name, decimal(report.grades[id]), from])}
      />
      <p className="text-sm text-fg-muted" id="readability-checker-counts">
        {number.format(counts.words)} {counts.words === 1 ? "word" : "words"},{" "}
        {number.format(counts.sentences)} {counts.sentences === 1 ? "sentence" : "sentences"},{" "}
        {number.format(counts.syllables)} {counts.syllables === 1 ? "syllable" : "syllables"}.
        {counts.sentences < SMOG_SENTENCES &&
          ` SMOG was made for ${SMOG_SENTENCES} sentences or more, so read it as a rough guide here.`}
      </p>

      {report.longCount > 0 && (
        <div className="grid gap-3">
          <h3 className="text-lg">Long sentences</h3>
          <p className="text-sm text-fg-muted" id="readability-checker-long">
            {number.format(report.longCount)}{" "}
            {report.longCount === 1 ? "sentence has" : "sentences have"} more than {LONG_SENTENCE}{" "}
            words.{" "}
            {report.longCount > report.longSentences.length &&
              `The ${report.longSentences.length} longest are shown. `}
            Hard words are marked.
          </p>
          {report.longSentences.map((sentence, index) => (
            <MatchText
              // biome-ignore lint/suspicious/noArrayIndexKey: a new report draws the whole list again
              key={index}
              id={`readability-checker-long-${index}`}
              label={`${sentence.words.length} words${
                sentence.words.length > VERY_LONG_SENTENCE ? ", very long" : ""
              }`}
              segments={segments(sentence)}
            />
          ))}
        </div>
      )}

      {report.hardWords.length > 0 && (
        <div className="grid gap-3">
          <h3 className="text-lg">Hard words you use most</h3>
          <DataTable
            id="readability-checker-words"
            label="Hard words by use"
            columns={["Word", "Times used", "Syllables"]}
            rows={report.hardWords.map(({ word, count, syllables }) => [
              word,
              number.format(count),
              String(syllables),
            ])}
          />
        </div>
      )}
    </section>
  );
}
