import { useCallback, useEffect, useRef, useState } from 'react'
import { Note } from 'tonal'
import { chordCandidates } from './analysis/segment'
import type { AnalysisResult, ChordSpan } from './analysis/types'
import { chordAtBeat } from './audio/playback'
import { PREVIEW_LYRICS, previewResult, previewScreen } from './devPreview'
import { lineAtBeat, parseLyrics, timeLyrics, type LyricLine } from './lyrics'
import { LazyScene } from './scene/LazyScene'
import { useSession, type Screen } from './useSession'
import './App.css'

export default function App() {
  const session = useSession()

  // Development preview: the later screens are only reachable after a real
  // recording, so `?preview=review` mounts them with a synthetic result. Lets
  // those screens be designed against something visible instead of guessed at.
  const preview = previewScreen()
  const screen = preview ?? session.screen
  const result = preview ? previewResult() : session.result

  // Give the preview some placeholder lines so the sing-along layout can be
  // seen with text in it. Runs once, and only in preview.
  useEffect(() => {
    if (preview && !session.lyrics) session.setLyrics(PREVIEW_LYRICS)
  }, [preview, session])

  return (
    <main className="stage" data-screen={screen}>
      <div className="glow" aria-hidden="true" />
      <LazyScene state={backdropState(session, screen)} />

      {screen === 'review' && result && (
        <Review session={session} result={result} />
      )}
      {screen === 'singing' && result && (
        <Singing
          session={session}
          result={result}
          // In preview the result is synthetic, so the session's own lyric
          // timing (which keys off `session.result`) has nothing to bind to.
          lines={preview ? timeLyrics(parseLyrics(PREVIEW_LYRICS), result.grid) : session.lyricLines}
        />
      )}

      {!preview && session.screen === 'idle' && <Idle session={session} />}
      {(preview === 'recording' || (!preview && session.screen === 'recording')) && (
        <Recording session={session} />
      )}
      {(preview === 'analysing' || (!preview && session.screen === 'analysing')) && (
        <Analysing session={session} />
      )}

      {session.error && <p className="error">{session.error}</p>}
    </main>
  )
}

type Session = ReturnType<typeof useSession>

/**
 * Feed the backdrop real musical values rather than a timer.
 *
 * The chord's root sets the hue, so the scene shifts colour when the harmony
 * moves; the beat phase drives the pulse, so it breathes in time with the
 * guitar instead of at some arbitrary rate of its own.
 */
function backdropState(session: Session, screen: Screen) {
  const result = session.result
  const singing = session.screen === 'singing' && result !== null
  // Review packs the most under the object - summary, chart, tempo, key,
  // lyrics and two actions - so the speaker lifts and shrinks to stay clear
  // of it. The canvas cannot see the DOM, so this has to be told.
  // Read from the rendered screen, not the session's: in preview mode the
  // session is still idle while a later screen is on display.
  const dense = screen === 'review'

  if (!singing) {
    // The microphone is open while idle too, so the water answers as soon as
    // you make a sound rather than waiting for you to commit to a take.
    const hearing = session.screen === 'recording' || session.listening
    return {
      dense,
      // Silence leaves the water genuinely still. The ripples exist because
      // someone is singing, which is the whole point of the image - an
      // ambient shimmer would make them mean nothing.
      level: hearing ? session.level * 2.5 : 0,
      beatPhase: 0,
      chordRoot: null,
      active: session.screen === 'recording',
      listening: hearing,
      midi: hearing ? session.midi : null,
      // Nothing is sounding yet, so the companion's hand rests.
      chord: null,
    }
  }

  const beat = (session.position / 60) * result.grid.bpm
  const symbol = chordAtBeat(result.chart, beat)
  const tonic = Note.chroma(result.key.tonic) ?? 0
  const root = symbol ? Note.chroma(symbol.replace(/m|dim|maj|7|b5/g, '')) : null

  return {
    dense,
    // Fraction of the way through the current beat, resetting each time.
    beatPhase: beat - Math.floor(beat),
    // Semitones above the key's tonic, so the colour tracks the harmony
    // relative to the song rather than to absolute pitch.
    chordRoot: root === null ? null : ((root - tonic) + 12) % 12,
    level: 0.4,
    active: true,
    listening: true,
    // The chord being played sets the ripple spacing during playback, so the
    // water keeps showing the harmony rather than freezing.
    midi: root === null ? null : 48 + root,
    // The companion frets whatever the guitar is playing.
    chord: symbol,
  }
}

function Idle({ session }: { session: Session }) {
  return (
    // Controls sit on the face of the speaker, the way they would on a real
    // one: the object is the interface rather than a picture above a toolbar.
    <section className="panelled">
      <div className="console">
        <button
          type="button"
          className="key key-record"
          onClick={session.startRecording}
          onPointerEnter={session.listen}
        >
          <span className="key-dot" aria-hidden="true" />
          Record
        </button>

        <button
          type="button"
          className="key"
          onClick={session.sing}
          disabled={!session.result}
          title={session.result ? undefined : 'Record something first'}
        >
          <span className="key-play" aria-hidden="true" />
          Play
        </button>
      </div>

      <p className="tap-word">
        {session.listening
          ? 'Listening. Sing when you are ready.'
          : 'Sing, and it will find your chords.'}
      </p>

      {/* Before recording, not after: you want the words in front of you while
          you sing. The app only ever times text the singer supplies. */}
      <LyricsEntry session={session} label="Add your lyrics" />
    </section>
  )
}

/**
 * The paste box for the singer's own words.
 *
 * Shown before recording and again on the review screen. The app never sources
 * lyrics - it only spaces text the singer supplies across the detected bars, so
 * nothing here reaches out for the words to a song.
 */
function LyricsEntry({
  session,
  label,
}: {
  session: Session
  label: string
}) {
  // Count the pasted lines directly rather than the timed ones: before a
  // recording exists there is no grid to time them against, so `lyricLines` is
  // empty and the count would read zero for text that is plainly there.
  const lines = parseLyrics(session.lyrics)
  const [open, setOpen] = useState(false)

  return (
    <div className="lyrics-entry" data-open={open || undefined}>
      <button
        type="button"
        className="lyrics-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="lyrics-mark" aria-hidden="true" />
        <span>{lines.length > 0 ? 'Your lyrics' : label}</span>
        {lines.length > 0 && (
          <span className="lyrics-count">{lines.length} lines</span>
        )}
      </button>

      {open && (
        <div className="lyrics-body">
          {/* Line numbers beside the text, so it is obvious that a line is the
              unit being timed - that one line becomes one highlighted step,
              and a blank line is not a step at all. */}
          <div className="lyrics-field">
            <pre className="lyrics-gutter" aria-hidden="true">
              {lines.map((_, index) => `${index + 1}\n`).join('')}
            </pre>
            <textarea
              value={session.lyrics}
              onChange={(event) => session.setLyrics(event.target.value)}
              placeholder={'One line per line.\nPaste or type your own words.'}
              rows={6}
              aria-label="Your lyrics"
              spellCheck={false}
            />
          </div>

          <div className="lyrics-foot">
            <p className="hint">
              {lines.length === 0
                ? 'Your own words only - the app never fetches lyrics.'
                : 'Shown while you record, and timed to the bars afterwards.'}
            </p>
            {lines.length > 0 && (
              <button
                type="button"
                className="lyrics-clear"
                onClick={() => session.setLyrics('')}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Recording({ session }: { session: Session }) {
  const lines = parseLyrics(session.lyrics)
  const { line, goTo } = useLyricCursor(lines.length)
  const sheet = useRef<HTMLOListElement>(null)

  // Keep the lit line in view as it moves down a long sheet.
  useEffect(() => {
    sheet.current
      ?.querySelector('[data-current]')
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [line])

  return (
    <section className="panelled recording">
      {/* The clock is small and the words are large, because while recording
          the words are what you are actually reading. */}
      <div className="recording-state">
        <span className="rec-dot" aria-hidden="true" />
        <span className="elapsed">{formatTime(session.elapsed)}</span>
      </div>

      <Level value={session.level} />

      {lines.length > 0 && (
        <>
          {/* Tapping the sheet moves to the next line. During recording there
              is no beat grid yet - it comes out of this very take - so the app
              cannot know which line you are on. Rather than guess and light
              the wrong one, it follows the singer: a tap always advances, and
              a new phrase after a pause advances too. */}
          <ol ref={sheet} className="sheet" aria-label="Your lyrics" data-following>
            {lines.map((text, index) => (
              <li
                key={`${index}-${text}`}
                data-current={index === line || undefined}
                data-past={index < line || undefined}
              >
                {/* Each line is its own target, so you can jump straight to
                    where you actually are instead of tapping "next" repeatedly
                    to catch up. */}
                <button type="button" onClick={() => goTo(index)}>
                  {text}
                </button>
              </li>
            ))}
          </ol>

          <p className="tap-word">Tap a line to move there. Space for the next.</p>
        </>
      )}

      {/* Matches the idle screen's control row: a compact key, not a
          full-width pill, so the two screens feel like one instrument. */}
      <div className="console">
        <button type="button" className="key" onClick={session.stopRecording}>
          <span className="key-stop" aria-hidden="true" />
          Done
        </button>
      </div>

      {lines.length === 0 && (
        <p className="tap-word">Listening. Nothing is playing back.</p>
      )}
    </section>
  )
}

/**
 * Which lyric line the singer is on, while recording.
 *
 * There is no beat grid during a take - it is derived from the recording that
 * is still being made - so the app genuinely does not know where in the words
 * the singer is, and pitch and level cannot identify words. Rather than infer
 * it and light the wrong line, the singer drives it: tap any line to jump to
 * it, or press space for the next.
 */
function useLyricCursor(count: number) {
  const [line, setLine] = useState(0)

  const advance = useCallback(() => {
    setLine((current) => Math.min(current + 1, Math.max(0, count - 1)))
  }, [count])

  /** Jump straight to a line, for a tap on that line. */
  const goTo = useCallback(
    (index: number) => setLine(Math.min(Math.max(0, index), Math.max(0, count - 1))),
    [count],
  )

  // Deliberately NOT auto-advancing on detected phrases.
  //
  // The first version moved on one line per sung phrase after a pause. It is
  // wrong: singers breathe mid-line and run lines together, so "one pause =
  // one line" desynchronises within a few lines, and from then on every line
  // is wrong. A highlight that drifts is worse than none, because you end up
  // fighting it while trying to sing. Pitch and level cannot identify WORDS,
  // so no threshold tuning fixes this - it needs the words themselves.
  //
  // Until then the singer drives it, which is always correct: tap any line to
  // jump straight to it, or press space for the next one.

  // Space advances too: hands on a guitar cannot always reach the screen.
  useEffect(() => {
    if (count === 0) return
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      event.preventDefault()
      advance()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [advance, count])

  return { line, goTo }
}

function Analysing({ session }: { session: Session }) {
  return (
    <section className="panelled">
      <div className="explain">
        <h2>{session.progress.stage || 'Listening back'}</h2>
      </div>
      <div className="warmup-track">
        <span
          className="warmup-fill"
          style={{ scale: `${Math.max(0.02, session.progress.fraction)} 1` }}
        />
      </div>
      <p className="tap-word">Working out the key, the beat and the chords.</p>
    </section>
  )
}

function Review({
  session,
  result,
}: {
  session: Session
  result: AnalysisResult
}) {
  const alternative = result.diagnostics.keyAlternative?.key
  const candidates = chordCandidates(result.key)

  return (
    <section className="review">
      <div className="summary">
        <Readout label="Key">
          {result.key.tonic} {result.key.mode}
        </Readout>
        <Readout label="Tempo">{result.grid.bpm} BPM</Readout>
        <Readout label="Chords">{result.chart.spans.length}</Readout>
      </div>

      <ol className="chart" aria-label="Chord chart">
        {result.chart.spans.map((span) => (
          <ChartSpan
            key={span.id}
            span={span}
            candidates={candidates}
            onChange={(symbol) => session.editChord(span.id, symbol)}
          />
        ))}
      </ol>

      {/* The corrections, below the thing they correct. Both are the same kind
          of action - "that reading is not quite right" - so they sit together
          rather than being separated by the chart. */}
      <div className="tempo-row">
        <span className="panel-label">Tempo</span>
        <input
          type="range"
          min={50}
          max={180}
          value={result.grid.bpm}
          onChange={(event) => session.setTempo(Number(event.target.value))}
          aria-label="Tempo in beats per minute"
        />
      </div>

      {alternative && (
        <button
          type="button"
          className="ghost"
          onClick={() => session.setKey(alternative)}
        >
          Sounds more like {alternative.tonic} {alternative.mode}?
        </button>
      )}

      {result.grid.confidence < 0.3 && (
        <p className="hint">
          The beat was hard to pin down. Nudge the tempo if it feels off.
        </p>
      )}

      {/* Lyrics stay reachable here too. They are entered before recording,
          but someone who skipped them should not have to re-record to add
          them - the timing is derived from the grid either way. */}
      <LyricsEntry session={session} label="Add lyrics to sing along to" />

      <div className="controls">
        <button type="button" className="mic" onClick={session.sing}>
          Sing along
        </button>
        <button type="button" className="ghost" onClick={session.reset}>
          Record again
        </button>
      </div>
    </section>
  )
}

function ChartSpan({
  span,
  candidates,
  onChange,
}: {
  span: ChordSpan
  candidates: string[]
  onChange: (symbol: string) => void
}) {
  return (
    <li
      className="chart-span"
      data-edited={span.edited || undefined}
      // Wider spans are held longer, so the chart reads as a timeline.
      style={{ flexGrow: span.lengthBeats }}
    >
      <select
        value={span.symbol}
        onChange={(event) => onChange(event.target.value)}
        aria-label={`Chord at beat ${span.startBeat}`}
      >
        {[...new Set([span.symbol, ...candidates])].map((symbol) => (
          <option key={symbol} value={symbol}>
            {symbol}
          </option>
        ))}
      </select>
      <span className="span-beats">{span.lengthBeats}</span>
    </li>
  )
}

function Singing({
  session,
  result,
  lines,
}: {
  session: Session
  result: AnalysisResult
  lines: LyricLine[]
}) {
  const currentBeat = (session.position / 60) * result.grid.bpm
  const current = chordAtBeat(result.chart, currentBeat)

  // Beats of chart shown to the right of the playhead. One bar of lead-in is
  // not enough to prepare for a change; four gives you time to see it coming.
  const lookahead = result.grid.beatsPerBar * 4

  // The singer's own lines, timed to the grid. Empty when none were supplied,
  // in which case the chord chart carries the screen on its own.
  const lyrics = lines
  const { index: lineIndex } = lineAtBeat(lyrics, currentBeat)

  return (
    <section className="singing">
      {lyrics.length > 0 && (
        <ol className="lyrics" aria-label="Lyrics">
          {lyrics.map((line, index) => {
            const offset = index - (lineIndex === -1 ? 0 : lineIndex)
            // Only the current line and its immediate neighbours are drawn;
            // a whole song of text at once is a wall, not a prompt.
            if (offset < -1 || offset > 2) return null
            return (
              <li
                key={line.id}
                data-current={offset === 0 || undefined}
                data-past={offset < 0 || undefined}
              >
                {line.text}
              </li>
            )
          })}
        </ol>
      )}

      {/* The chord and the clock on one row: both answer "where am I", and
          stacking them spent vertical space this screen does not have. */}
      <div className="now-playing">
        <span className="now-chord">{current ?? '—'}</span>
        <span className="now-time">{formatTime(session.position)}</span>
      </div>

      <div className="scroller" aria-label="Chord chart">
        {/* The playhead stays put and the chart slides under it, which reads
            far better than moving a marker along a static chart. */}
        <div className="playhead" aria-hidden="true" />
        <ol
          className="track"
          style={{
            // One beat is one unit of width; translate by the current beat so
            // "now" always sits at the playhead.
            transform: `translateX(calc(var(--beat) * ${-currentBeat}))`,
          }}
        >
          {result.chart.spans.map((span) => {
            const distance = span.startBeat - currentBeat
            const isCurrent =
              currentBeat >= span.startBeat &&
              currentBeat < span.startBeat + span.lengthBeats

            return (
              <li
                key={span.id}
                className="track-chord"
                data-current={isCurrent || undefined}
                data-past={span.startBeat + span.lengthBeats <= currentBeat || undefined}
                style={{
                  left: `calc(var(--beat) * ${span.startBeat})`,
                  width: `calc(var(--beat) * ${span.lengthBeats} - 0.375rem)`,
                }}
                // Keep far-off chords out of the accessibility tree churn.
                aria-hidden={distance > lookahead || undefined}
              >
                <span className="track-symbol">{span.symbol}</span>
              </li>
            )
          })}
        </ol>
      </div>

      <BeatPulse grid={result.grid} beat={currentBeat} />

      {/* A compact key, matching every other screen's controls, rather than a
          full-width pill that made this screen look like a different app. */}
      <div className="console">
        <button type="button" className="key" onClick={session.stopSinging}>
          <span className="key-stop" aria-hidden="true" />
          Stop
        </button>
      </div>
    </section>
  )
}

/** Four dots marking position within the bar, so the pulse is visible. */
function BeatPulse({
  grid,
  beat,
}: {
  grid: AnalysisResult['grid']
  beat: number
}) {
  const inBar = Math.floor(beat) % grid.beatsPerBar

  return (
    <div className="pulse" aria-hidden="true">
      {Array.from({ length: grid.beatsPerBar }, (_, index) => (
        <span key={index} data-on={index === inBar || undefined} />
      ))}
    </div>
  )
}

function Readout({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="panel">
      <span className="panel-label">{label}</span>
      <span className="panel-value">{children}</span>
    </div>
  )
}

function Level({ value }: { value: number }) {
  // RMS is small and non-linear; a cube root spreads singing across the bar.
  const filled = Math.min(1, Math.cbrt(value / 0.35))

  return (
    <div
      className="level"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={Number(filled.toFixed(2))}
      aria-label="Input level"
    >
      <span className="level-fill" style={{ scale: `${filled} 1` }} />
    </div>
  )
}

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
