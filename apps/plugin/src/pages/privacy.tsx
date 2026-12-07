// "Import play activity CSV": the sheet that picks Apple's privacy export,
// says what is in it, and adds it to Elbert's own listening history. Not to
// Last.fm: it refuses plays older than 14 days, which an export always is.

import { Button, Column, type Page, Row, ScrollPage, Spacer, Spinner, StatusLine, Text } from '@evolvedmesh/elbert-plugin-sdk';
import { importPlays, readExport } from '../privacy/import';
import { breakdown, type ParseResult, playsByYear } from '../privacy/parse';
import { definePage, errorText, isCompact } from './common';

interface Model {
  /** Null while the export is being read (or imported), when [progress] says what is happening. */
  result: ParseResult | null;
  progress: string;
}

function points(r: ParseResult) {
  const out: { icon: string; text: string }[] = [
    {
      icon: 'layers',
      text: `Apple saves a new row every time you pause or skip ahead, so one song can take up several rows. The ${r.rows} rows in the file add up to ${r.listens} listens.`,
    },
  ];
  if (r.tooShort > 0)
    out.push({ icon: 'skip-forward', text: `${r.tooShort} listens were too short to count. A song counts once you hear half of it, or four minutes of it.` });
  if (r.noArtist > 0)
    out.push({
      icon: 'user-x',
      text: `${r.noArtist} plays were left out because Elbert couldn't tell who the artist was. Apple's file doesn't include artists, so Elbert looks them up by song title. If a title belongs to more than one artist, it is skipped.`,
    });
  if (r.duplicates > 0)
    out.push({
      icon: 'copy',
      text: `${r.duplicates} were skipped because they were already counted. Some songs you played in Elbert also show up in Apple's file.`,
    });
  if (r.unreadable > 0) out.push({ icon: 'circle-alert', text: `${r.unreadable} rows were missing a song title or time, so they were skipped.` });
  out.push({ icon: 'info', text: "They go to Elbert's statistics page. Last.fm only accepts plays from the last 14 days, so they aren't sent there." });
  return out;
}

async function start(m: Model, page: Page) {
  const paths = await elbert.ui.pickFiles({ extensions: ['csv'], multiple: true, title: 'Apple Music Play Activity.csv' });
  if (!paths.length) return page.dismiss(null);
  const progress = (text: string) => {
    m.progress = text;
    page.refresh();
  };
  progress('Reading the export…');
  let result: ParseResult;
  try {
    result = await readExport(paths, (rows) => progress(`Reading the export… ${rows.toLocaleString()} rows`));
  } catch (e) {
    return page.dismiss(`Could not read the export: ${errorText(e)}`);
  }
  // Say *why* when nothing came through — "nothing to import" alone is what
  // made a missing artist column look like an empty file.
  if (result.error) return page.dismiss(result.error);
  if (!result.plays.length) return page.dismiss(`Nothing in the export could be imported. ${breakdown(result)}`);

  m.result = result;
  page.refresh();
}

async function confirm(m: Model, page: Page, result: ParseResult) {
  m.result = null;
  m.progress = 'Importing…';
  page.refresh();
  try {
    await page.dismiss(await importPlays(result.plays));
  } catch (e) {
    await page.dismiss(errorText(e));
  }
}

function Confirm({ m, page, result: r }: { m: Model; page: Page; result: ParseResult }) {
  const years = playsByYear(r);
  const span = years.length === 0 ? '' : years.length === 1 ? `${years[0][0]}` : `${years[0][0]}–${years[years.length - 1][0]}`;
  return (
    <Column key="confirm" gap={8}>
      <Text role="headlineSmall">Import Apple Music play activity?</Text>
      <Spacer size={4} />
      <Text role="bodyMedium" weight={600}>
        {`Found ${r.plays.length} plays from ${span}, each with the date and time it was played.`}
      </Text>
      <Spacer size={4} />
      {points(r).map((p) => (
        <StatusLine key={p.icon} icon={p.icon} iconSize={15} role="bodySmall" textColor="onSurfaceVariant" text={p.text} />
      ))}
      <Spacer size={12} />
      <Row gap={8} justify="end">
        <Button variant="text" label="Cancel" onPress={() => page.dismiss(null)} />
        <Button label={`Import ${r.plays.length}`} onPress={() => confirm(m, page, r)} />
      </Row>
    </Column>
  );
}

definePage<Model>('privacyImport', {
  open(page) {
    const m: Model = { result: null, progress: 'Choose the export to import…' };
    setTimeout(() => void start(m, page), 0);
    return m;
  },
  render(m, page) {
    return (
      <ScrollPage>
        <Column key="content" padding={[16, isCompact(page) ? 8 : 20, 0, isCompact(page) ? 8 : 20]}>
          {m.result ? (
            <Confirm m={m} page={page} result={m.result} />
          ) : (
            <Row key="progress" gap={14} padding={[40, 0]}>
              <Spinner size={20} />
              <Column flex={1}>
                <Text role="bodyMedium">{m.progress}</Text>
              </Column>
            </Row>
          )}
        </Column>
      </ScrollPage>
    );
  },
});

/** Opens the import; shows what came of it. */
export async function runPrivacyImport() {
  const message = await elbert.ui.sheet<string>({ page: 'privacyImport' });
  if (message) await elbert.ui.toast(message);
}
