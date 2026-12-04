// Apple Music **Wrapped**: a year of Replay (or every year) as a scroll-through
// story, one full-screen slide per page of Elbert's `StoryPager`. The slides
// are built by `replay/story.ts`; a slide's `kind` picks its layout here, and
// its entrances play as it arrives.

import {
  BadgeRail,
  BarChart,
  Button,
  Card,
  type Child,
  Column,
  CountUp,
  Cover,
  ErrorView,
  FitText,
  GradientFill,
  Orb,
  type Page,
  Particles,
  Reveal,
  Row,
  ShareBars,
  Spacer,
  Stack,
  StoryPager,
  Text,
  Waves,
} from '@evolvedmesh/elbert-plugin-sdk';
import { replay, replayYears } from '../data';
import type { Item, Summary } from '../orchard/client';
import type { AllTime } from '../replay/alltime';
import { loadAllTime, monthsOf } from '../replay/load';
import { buildAllTimeStory, buildYearStory, type RankRow, type Slide } from '../replay/story';
import { onTimeUnitChange, timeUnit } from '../replay/unit';
import { definePage, errorText, onClose, openItem, PageLoader, routes, SECTION } from './common';

type Inputs = { summary: Summary; months: Summary[] } | { all: AllTime };

interface Model {
  /** `all`, or the year. */
  year: string;
  inputs: Inputs | null;
  error: string | null;
}

/** What a slide needs to react to a press. */
interface Actions {
  open: (rail: string, index: number) => unknown;
  /** Whether that entry leads anywhere. */
  has: (rail: string, index: number) => boolean;
  playlist: () => unknown;
  replay: () => unknown;
}

// ---- Slides ----------------------------------------------------------------------------

/** A slide's backdrop; the pager cross-fades them as it scrolls. */
function Backdrop({ slide }: { slide: Slide }) {
  return (
    <Stack fit="expand">
      <GradientFill colors={[slide.bg1, slide.bg2]} angle={0.08} />
      <GradientFill kind="radial" colors={[slide.fg, slide.bg1]} opacity={0.12} centerX={-0.7} centerY={-0.8} radius={1} />
      <Orb color="tertiary" opacity={0.3} size={1.1} x={0.9} y={-0.7} driftX={0.2} driftY={0.15} seconds={22} />
      <Orb color="primary" opacity={0.28} size={1} x={-0.9} y={0.8} driftX={0.15} driftY={0.2} seconds={30} phase={0.4} />
      <Waves colors={[slide.fg, slide.fg]} opacity={0.07} baseline={0.82} amplitude={0.05} seconds={16} />
      <Particles color={slide.fg} opacity={0.4} count={48} size={2.6} speed={0.025} />
    </Stack>
  );
}

/** The column every slide's content sits in: centred, a readable width on a wide page. */
function Frame({ page, children }: { page: Page; children: Child }) {
  // Stretched, never start-aligned: `FitText` and `CountUp` size themselves to the width they are given.
  const column = (
    <Column padding={[56, 28, 40, 28]} flex={3}>
      {children}
    </Column>
  );
  if (page.layout !== 'expanded') return column;
  return (
    <Row>
      <Spacer flex={1} />
      {column}
      <Spacer flex={1} />
    </Row>
  );
}

/** Top songs / artists / albums: a ranked list that lands row by row. */
function RankRows({ rows, rail, actions }: { rows: RankRow[]; rail: string; actions: Actions }) {
  return (
    <Column key="rows" gap={8}>
      {rows.map((r) => (
        <Reveal key={r.rank} delayMs={r.delayMs}>
          <Card tone="low" padding={[8, 12]} onPress={actions.has(rail, r.index) ? () => actions.open(rail, r.index) : undefined}>
            <Row gap={14}>
              <Text role="headlineMedium" size={34} weight={900} color="primary">
                {r.rank}
              </Text>
              <Cover src={r.cover} size={56} radius={12} />
              <Column flex={1}>
                <Text role="titleMedium" weight={700} maxLines={1}>
                  {r.title}
                </Text>
                <Text role="bodyMedium" color="onSurfaceVariant" maxLines={1}>
                  {r.subtitle}
                </Text>
              </Column>
              <Text role="labelLarge" weight={700} color="onSurfaceVariant">
                {r.caption}
              </Text>
            </Row>
          </Card>
        </Reveal>
      ))}
    </Column>
  );
}

function SlideView({ page, slide, actions }: { page: Page; slide: Slide; actions: Actions }) {
  const { fg } = slide;
  switch (slide.kind) {
    case 'intro':
      return (
        <Frame page={page}>
          <Reveal delayMs={200}>
            <Text role="labelLarge" weight={700} letterSpacing={4} color={fg}>
              {slide.caption}
            </Text>
          </Reveal>
          <Spacer size={8} />
          <Reveal delayMs={350}>
            <FitText text={slide.title} size={168} minSize={40} weight={900} color={fg} />
          </Reveal>
          <Spacer size={12} />
          <Reveal delayMs={650}>
            <Text role="displayMedium" size={56} weight={300} color={fg}>
              Replay
            </Text>
          </Reveal>
          <Spacer size={28} />
          <Reveal delayMs={900}>
            <Text role="titleLarge" color={fg}>
              {slide.line}
            </Text>
          </Reveal>
        </Frame>
      );
    case 'time':
      return (
        <Frame page={page}>
          <Reveal delayMs={150}>
            <Text role="titleLarge" color={fg}>
              This year you listened for
            </Text>
          </Reveal>
          <CountUp value={slide.value} size={150} weight={900} color={fg} delayMs={350} durationMs={1800} />
          <Reveal delayMs={600}>
            <Text role="displaySmall" size={44} weight={700} color={fg}>
              {slide.noun}
            </Text>
          </Reveal>
          <Spacer size={24} />
          <Reveal delayMs={1500}>
            <Text role="titleMedium" color={fg}>
              {slide.line}
            </Text>
          </Reveal>
        </Frame>
      );
    case 'counts': {
      // Two by two, in equal columns: `CountUp` sizes itself to the width it is
      // given, and a wrapping row would give it none.
      const lines = [slide.tiles.slice(0, 2), slide.tiles.slice(2, 4)].filter((line) => line.length);
      return (
        <Frame page={page}>
          <Reveal delayMs={150}>
            <Text role="titleLarge" color={fg}>
              Along the way, you explored
            </Text>
          </Reveal>
          <Spacer size={20} />
          {lines.map((line) => (
            <Row key={line[0].label} gap={36} padding={[0, 0, 22, 0]} align="start">
              {line.map((t) => (
                <Column key={t.label} flex={1}>
                  <CountUp value={t.value} size={84} weight={900} color={fg} delayMs={300} durationMs={1500} />
                  <Text role="titleLarge" weight={600} color={fg}>
                    {t.label}
                  </Text>
                </Column>
              ))}
              {line.length < 2 ? <Spacer key="fill" flex={1} /> : null}
            </Row>
          ))}
        </Frame>
      );
    }
    case 'topSong':
      return (
        <Frame page={page}>
          <Reveal delayMs={100}>
            <Text role="titleLarge" color={fg}>
              Your number one song
            </Text>
          </Reveal>
          <Spacer size={18} />
          <Reveal delayMs={300}>
            <Row gap={16} align="end">
              <Cover src={slide.cover} size={220} radius={24} />
              {actions.has('topSong', 0) ? <Button variant="tonal" icon="arrow-up-right" label="Open song" onPress={() => actions.open('topSong', 0)} /> : null}
            </Row>
          </Reveal>
          <Spacer size={18} />
          <Reveal delayMs={500}>
            <FitText text={slide.title} size={44} minSize={22} weight={800} color={fg} maxLines={2} />
          </Reveal>
          <Reveal delayMs={600}>
            <Text role="titleMedium" color={fg} maxLines={1}>
              {slide.subtitle}
            </Text>
          </Reveal>
          <Spacer size={14} />
          <CountUp value={slide.plays} suffix=" plays" size={64} weight={900} color={fg} delayMs={800} durationMs={1500} />
          <Reveal delayMs={1700}>
            <Text role="bodyLarge" color={fg}>
              {slide.line}
            </Text>
          </Reveal>
          {slide.hasSince ? (
            <Reveal delayMs={1800}>
              <Text role="bodyMedium" color={fg}>
                {slide.since}
              </Text>
            </Reveal>
          ) : null}
        </Frame>
      );
    case 'topArtist':
      return (
        <Frame page={page}>
          <Reveal delayMs={100}>
            <Text role="titleLarge" color={fg}>
              Your top artist
            </Text>
          </Reveal>
          <Spacer size={18} />
          <Reveal delayMs={300}>
            <Row gap={16} align="end">
              <Cover src={slide.cover} size={220} radius={110} icon="mic-vocal" />
              {actions.has('topArtist', 0) ? (
                <Button variant="tonal" icon="arrow-up-right" label="Open artist" onPress={() => actions.open('topArtist', 0)} />
              ) : null}
            </Row>
          </Reveal>
          <Spacer size={18} />
          <Reveal delayMs={500}>
            <FitText text={slide.title} size={76} minSize={30} weight={900} color={fg} maxLines={2} />
          </Reveal>
          <Reveal delayMs={700}>
            <Text role="headlineSmall" weight={700} color={fg}>
              {slide.caption}
            </Text>
          </Reveal>
          <Reveal delayMs={900}>
            <Text role="titleMedium" color={fg}>
              {slide.line}
            </Text>
          </Reveal>
        </Frame>
      );
    case 'songs':
    case 'artists':
    case 'albums':
      return (
        <Frame page={page}>
          <Reveal delayMs={100}>
            <Text role="headlineLarge" size={36} weight={800} color={fg}>
              {slide.heading}
            </Text>
          </Reveal>
          <Spacer size={18} />
          <RankRows rows={slide.rows} rail={slide.kind} actions={actions} />
        </Frame>
      );
    case 'genres':
      return (
        <Frame page={page}>
          <Reveal delayMs={100}>
            <Text role="titleLarge" color={fg}>
              {slide.heading}
            </Text>
          </Reveal>
          <Reveal delayMs={250}>
            <FitText text={slide.lead} size={72} minSize={28} weight={900} color={fg} />
          </Reveal>
          <Spacer size={18} />
          <Reveal delayMs={600}>
            <ShareBars items={slide.bars} />
          </Reveal>
        </Frame>
      );
    case 'months':
      return (
        <Frame page={page}>
          <Reveal delayMs={100}>
            <Text role="titleLarge" color={fg}>
              {slide.heading}
            </Text>
          </Reveal>
          <Reveal delayMs={250}>
            <FitText text={slide.lead} size={80} minSize={30} weight={900} color={fg} />
          </Reveal>
          <Reveal delayMs={400}>
            <Text role="titleMedium" color={fg}>
              {slide.line}
            </Text>
          </Reveal>
          <Spacer size={20} />
          <Reveal delayMs={600}>
            <BarChart bars={slide.bars} height={190} animationKey={slide.animationKey} />
          </Reveal>
        </Frame>
      );
    case 'milestones':
      return (
        <Frame page={page}>
          <Reveal delayMs={100}>
            <Text role="headlineLarge" size={36} weight={800} color={fg}>
              {slide.heading}
            </Text>
          </Reveal>
          <Spacer size={18} />
          <Reveal delayMs={400}>
            <BadgeRail items={slide.badges} />
          </Reveal>
        </Frame>
      );
    case 'outro':
      return (
        <Frame page={page}>
          <Reveal delayMs={150}>
            <FitText text={slide.title} size={64} minSize={28} weight={900} color={fg} />
          </Reveal>
          <Spacer size={10} />
          <Reveal delayMs={400}>
            <Text role="titleLarge" color={fg}>
              {slide.line}
            </Text>
          </Reveal>
          <Spacer size={28} />
          <Reveal delayMs={700}>
            <Row gap={12} wrap>
              {slide.hasPlaylist ? <Button icon="list-music" label="Play your Replay playlist" onPress={actions.playlist} /> : null}
              <Button variant="tonal" icon="chart-no-axes-column" label="Full Replay" onPress={actions.replay} />
            </Row>
          </Reveal>
        </Frame>
      );
  }
}

// ---- The page ---------------------------------------------------------------------------

async function load(m: Model, page: Page) {
  try {
    if (m.year === 'all') {
      m.inputs = { all: (await loadAllTime()).all };
    } else {
      const years = (await replayYears()).summaries;
      const year = years.find((y) => y.period === 'year' && `${y.year}` === m.year);
      if (!year) throw new Error(`Apple has no Replay for ${m.year}.`);
      const [summary, months] = await Promise.all([replay(year.id), monthsOf(year.year)]);
      m.inputs = { summary, months };
    }
  } catch (e) {
    m.error = errorText(e);
  }
  page.refresh();
}

definePage<Model>('wrapped', {
  open(page) {
    const m: Model = { year: page.params.year ?? '', inputs: null, error: null };
    onClose(
      page,
      onTimeUnitChange(() => page.refresh()),
    );
    void load(m, page);
    return m;
  },
  render(m, page) {
    if (m.error) return <ErrorView message={m.error} />;
    if (!m.inputs) return <PageLoader />;
    const unit = timeUnit();
    const story = 'all' in m.inputs ? buildAllTimeStory(m.inputs.all, unit) : buildYearStory(m.inputs.summary, m.inputs.months, unit);
    const item = (rail: string, index: number): Item | undefined => story.items[rail]?.[index];
    const back = () => elbert.ui.navigate(`${SECTION}/replay`, { mode: 'go' });
    const actions: Actions = {
      has: (rail, index) => !!item(rail, index),
      open: (rail, index) => {
        const found = item(rail, index);
        if (found) return openItem(found);
      },
      playlist: () => {
        if (story.playlistId) return elbert.ui.navigate(routes.playlist(story.playlistId));
      },
      replay: back,
    };
    return (
      <Stack fit="expand">
        <StoryPager restartKey={`${m.year}:${unit}`} backgrounds={story.slides.map((slide) => <Backdrop slide={slide} />)}>
          {story.slides.map((slide) => (
            <Column key={slide.kind}>
              <SlideView page={page} slide={slide} actions={actions} />
            </Column>
          ))}
        </StoryPager>
        <Column key="back" align="start" padding={[page.layout === 'compact' ? 48 : 16, 16, 0, 16]}>
          <Button variant="tonal" icon="arrow-left" label="Replay" onPress={back} />
        </Column>
      </Stack>
    );
  },
});
