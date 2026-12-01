import { toServerTime, type AnswerAck, type JoinAck, type SessionConfig, type SessionView } from 'game-core';
import { msg } from 'i18n';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { api, type BlindtestCatalog } from '../api/client';
import { fieldText } from '../forms/fieldText';
import { isAdmin, useAuth } from '../hooks/useAuth';
import { useFullscreen } from '../hooks/useFullscreen';
import { useCountdown, useGameSocket } from '../hooks/useGameSocket';
import { useWakeLock } from '../hooks/useWakeLock';
import { useLocale } from '../i18n/locale-context';
import { RoundPanel } from './Player';
import { joinUrl } from '../tools/api-url';
import { Button, Chip, Loading } from '../ui';
import { BlindtestAudio } from '../ui/BlindtestAudio';
import { Ceremony } from '../ui/Ceremony';
import { RevealImage } from '../ui/RevealImage';
import { TimingLimits } from '../ui/TimingLimits';
import { YearSetting } from '../ui/YearSetting';
import './play.css';

/**
 * The host screen: the television.
 *
 * Everything on it is sized to be read across a room, and there is no navigation at
 * all. It is a real route keyed by the join code, so a refresh reattaches to the
 * running game instead of ending it, which is what the old implementation did.
 */
/**
 * The clip window's four numbers, and the words the editor already uses for them.
 *
 * Reused rather than reworded: a host who has ever opened the media editor has
 * seen these exact labels against these exact fields, and two names for one
 * number is how a form teaches somebody the wrong thing.
 */
const CLIP_FIELDS = [
  { key: 'startGuess', group: 'field.guessClip', edge: 'field.start' },
  { key: 'endGuess', group: 'field.guessClip', edge: 'field.end' },
  { key: 'startReveal', group: 'field.revealClip', edge: 'field.start' },
  { key: 'endReveal', group: 'field.revealClip', edge: 'field.end' }
] as const;

const CLIP_KEYS = CLIP_FIELDS.map((field) => field.key);

/** One answer as the correction form holds it: the answer, and what else counts as it. */
interface CorrectedField {
  value: string;
  /** One accepted spelling per line. Split on the way out, joined on the way in. */
  aliases: string;
}

export default function Host() {
  const { code = '' } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  /**
   * Whether this screen is also a player.
   *
   * It used to be read straight off the URL and never changed, so the decision
   * was made on the launch screen before the room existed — by somebody who did
   * not yet know whether anybody else was coming. The query string is still where
   * it starts, because "play alone" is a reasonable thing to click from the
   * launcher, but it is a starting value now rather than a verdict: the lobby can
   * flip it either way until the game begins.
   */
  const [solo, setSolo] = useState(() => params.get('solo') === '1');
  const { socket, connected, session, error, serverNow } = useGameSocket();
  const { t, locale } = useLocale();
  const { user } = useAuth();
  /**
   * Whether to *offer* the correction controls. The server decides whether to
   * honour them, against the role on the session rather than this.
   */
  const canCorrect = isAdmin(user);

  const [hostToken] = useState(() => sessionStorage.getItem(`kune.host.${code}`) ?? '');
  const [openError, setOpenError] = useState<string | null>(null);
  /** Whether the host has already asked an endless game to wind up. */
  const [stopping, setStopping] = useState(false);
  /**
   * The round whose library entry this screen just threw away.
   *
   * Kept so the button can be replaced by a word rather than by nothing: the
   * server stops sending `libraryCode` the instant the row is gone, which would
   * otherwise make the button vanish with no sign that pressing it did anything.
   * Keyed by round id so it clears itself on the next one.
   */
  const [flagged, setFlagged] = useState('');
  /**
   * The correction being typed, keyed by answer field, or null when closed.
   *
   * Held in one object rather than an input each, because the fields are the
   * round's and vary by kind: a blind test asks for a title and an artist, an
   * anime opening for the work alone.
   *
   * Each field carries the answer and the other spellings that are to count as
   * it, the second as one per line - a title can contain a comma and regularly
   * does, so a separator the room has to think about before typing is the wrong
   * separator.
   */
  const [correcting, setCorrecting] = useState<Record<string, CorrectedField> | null>(null);
  /**
   * How hard the round is held to be, 0 to 100, as typed. Empty leaves it alone.
   *
   * Beside the answers rather than with the clip window, because it is the one
   * number on this form that is a judgement rather than a measurement: the model
   * guessed it from how famous it thought the answer was, and a room that has
   * just watched nobody get it knows better.
   */
  const [difficulty, setDifficulty] = useState('');
  /**
   * The clip window being typed, in seconds, or null when the form is closed.
   *
   * Apart from the answers because it is a different kind of mistake: the model
   * read the title wrong, or the chorus lookup missed and the round opens on an
   * intro. Either can be right while the other is wrong, and the server takes
   * them independently.
   */
  const [clip, setClip] = useState<Record<string, string> | null>(null);
  /**
   * The genre the round is being moved to, by id. Empty leaves it alone.
   *
   * The search that found a generated round chose its genre, and a search has
   * no idea what a genre is. The room hears a pop song in a rap evening at
   * once, and this is where it can be refiled for every room after it.
   */
  const [genre, setGenre] = useState('');
  /**
   * The round the correction form was opened on.
   *
   * Everything in the form was typed against that round, so the form belongs
   * to it: once the game moves on (the host presses "next" with it open), it
   * closes rather than showing one song's artist, title and genre over the
   * next one, where saving would write them into the wrong song, catalogue
   * row included. The server holds the same line with the id sent below.
   */
  const [correctingRound, setCorrectingRound] = useState('');
  /** The genres, for the picker. Fetched once, and only by an admin. */
  const [catalog, setCatalog] = useState<BlindtestCatalog | null>(null);

  useEffect(() => {
    if (!canCorrect) return;
    let cancelled = false;
    api
      .blindtestCatalog()
      .then((loaded) => {
        if (!cancelled) setCatalog(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canCorrect]);

  // Re-runs on every reconnect: a fresh socket after a drop knows nothing, so
  // the television re-presents its token each time the line comes back.
  useEffect(() => {
    if (!socket || !connected || !hostToken) return;

    async function open(target: NonNullable<typeof socket>) {
      try {
        // socket.io's ack types do not survive `timeout()`, so the shape is
        // asserted once here rather than spreading `any` through the component.
        const ack = (await target.timeout(5000).emitWithAck('host:open', { code, hostToken })) as JoinAck;

        if (ack.ok) {
          setOpenError(null);
        } else {
          setOpenError(ack.error ?? t(msg('host.openFailed')));
        }
      } catch {
        setOpenError(t(msg('play.serverQuiet')));
      }
    }

    void open(socket);
  }, [socket, connected, hostToken, code, t]);

  const round = session?.hostRound ?? null;
  const formOpen = correcting !== null && round !== null && correctingRound === round.roundId;
  const remaining = useCountdown(round?.phaseEndsAt ?? null, serverNow);

  const blindtestCode = round?.kind === 'blindtest' ? ((round.payload as { code?: string }).code ?? '') : '';

  /**
   * The genres this round could move to: only those asking for the answers it
   * has. An artist and a title cannot become an anime by changing shelf, and
   * the server refuses it too. Grouped by section, as the setup screen lists
   * them.
   */
  const roundShape = round?.answers.some((answer) => answer.key === 'work') ? 'work' : 'artist-title';
  const genreGroups = (catalog?.sections ?? [])
    .map((section) => ({
      section,
      genres: (catalog?.genres ?? []).filter(
        (candidate) => candidate.section === section.id && candidate.answerShape === roundShape
      )
    }))
    .filter((group) => group.genres.length > 0);
  /**
   * Whether the round's genre is one of the options on offer.
   *
   * Not the same as being a known genre: a round filed under a genre of the
   * other answer shape (an artist and a title under anime openings) is known
   * and not listed, and the select then showed the first option as chosen
   * while holding the real one, so picking that option did nothing at all.
   */
  const listedGenre = genreGroups.some((group) => group.genres.some((candidate) => candidate.id === round?.category));
  const currentGenreName =
    (catalog?.genres ?? []).find((candidate) => candidate.id === round?.category)?.label ?? round?.category ?? '';

  /**
   * Whether the media plays here.
   *
   * It does unless the room asked for one screen only and that screen is
   * somebody else's — the phone plugged into the television, or the laptop that
   * joined as a player because it was the device sitting under the projector.
   * This screen keeps its prompts, its clock and its controls either way: the
   * question is where the media goes, not who presses "next".
   */
  const isStage = !session?.tvOnly || session.tvPlayerId === null;

  // A label is a prompt only if the host wrote one. Generated answers have none,
  // and a stock one from the kind arrives as a catalogue key.
  const prompts = (round?.answers ?? []).map((answer) => fieldText(t, answer.label).trim()).filter(Boolean);

  /** Nothing is pressed here for minutes at a time, and the room is watching it. */
  useWakeLock();
  const { ref: shellRef, active: isFullscreen, toggle: toggleFullscreen } = useFullscreen<HTMLDivElement>();

  /**
   * The keys, because the host is standing at a laptop, not sitting at one.
   *
   * Everything on this screen was a mouse target, and the mouse is on a table
   * behind whoever is running the evening. One hand on the space bar is how a
   * quiz is actually hosted: press, read the answer out, press again.
   *
   * The guards are the whole of the difficulty. A key must not be stolen from
   * anything being typed into — the correction form lives on this screen — and
   * must not be stolen from a focused button either, where the browser already
   * turns Space and Enter into a click and would otherwise fire twice. Any
   * modifier means the press belongs to the browser: Ctrl-P is printing.
   */
  useEffect(() => {
    if (!socket || !hostToken) return;

    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (formOpen) return;

      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable) return;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName)) return;

      const press = () => event.preventDefault();

      switch (event.key) {
        case ' ':
        case 'Enter':
          press();
          // In the lobby the one thing to do is begin; after it, move on.
          if (session?.phase === 'lobby') socket?.emit('host:start', { hostToken });
          else if (round) socket?.emit('host:advance', { hostToken });
          return;
        case 'p':
        case 'P':
          if (!round) return;
          press();
          socket?.emit('host:holdRound', { hostToken, hold: !round.held });
          return;
        case 'c':
        case 'C':
          if (round?.phase !== 'answering') return;
          press();
          socket?.emit('host:closeAnswers', { hostToken });
          return;
        case 'f':
        case 'F':
          press();
          toggleFullscreen();
          return;
        default:
      }
    }

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [socket, hostToken, session?.phase, round, formOpen, toggleFullscreen]);

  if (!hostToken) {
    return (
      <div className="jeu-screen jeu-center">
        <p className="play-note">{t(msg('host.noToken'))}</p>
        <Button variant="secondary" onClick={() => void navigate('/playlists')}>
          {t(msg('host.myPlaylists'))}
        </Button>
      </div>
    );
  }

  if (openError) {
    return (
      <div className="jeu-screen jeu-center">
        <p className="play-note">{openError}</p>
        <Button variant="secondary" onClick={() => void navigate('/playlists')}>
          {t(msg('host.myPlaylists'))}
        </Button>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="jeu-screen jeu-center">
        <Loading label={t(msg('host.connectingToGame'))} />
      </div>
    );
  }

  const url = joinUrl(code);

  return (
    <div ref={shellRef} className="jeu-screen jeu-fixed">
      <header className="host-top">
        <span className="host-code">{code}</span>
        <span className="host-progress tabular">
          {round
            ? /**
               * An endless game has no denominator.
               *
               * `total` is the length of the order, which in this mode grows by one
               * every time the buffer tops up. Printed as a fraction it counts
               * "3 / 7" then "4 / 8": a progress bar that never progresses, because
               * the thing it measures against is being extended as you play.
               */
              session.infinite
              ? `${round.index + 1} · ∞`
              : `${round.index + 1} / ${round.total}`
            : t(msg('play.playerCount', { count: session.players.length }))}
        </span>
        {/**
         * The only graceful way out of an endless game.
         *
         * "Terminer" destroys the session, which banks the scores but skips
         * straight past the podium. This stops the refill instead, so the round on
         * screen finishes, the order runs out, and the ceremony happens the way it
         * does in every other game. Hidden once pressed, because it is not
         * reversible and a second press would say nothing new.
         */}
        {session.infinite && session.phase === 'playing' && !stopping && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStopping(true);
              void api.blindtestStop(code).catch(() => setStopping(false));
            }}
          >
            {t(msg('host.stopAfterRound'))}
          </Button>
        )}
        {/* A quiz on a television, under a tab strip, with a mouse pointer parked
            over the question. The room is looking at this screen and at nothing
            else, so everything that is not the game should go. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={toggleFullscreen}
          aria-label={t(msg(isFullscreen ? 'site.fullscreen.exit' : 'site.fullscreen'))}
        >
          ⛶
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            void api.endSession(code).finally(() => void navigate('/playlists'));
          }}
        >
          {t(msg('host.end'))}
        </Button>
      </header>

      {session.phase === 'lobby' && session.oral && (
        <div className="host-lobby">
          <div className="stack-4" style={{ alignItems: 'center', textAlign: 'center' }}>
            <p className="play-label">{t(msg('host.oral'))}</p>
            <p className="host-prompt">{t(msg('host.oralPrompt'))}</p>
            <p className="play-note">{t(msg('host.oralNote'))}</p>
            {/* Nothing to wait for, so nothing disables this. */}
            <Button variant="primary" size="lg" onClick={() => socket?.emit('host:start', { hostToken })}>
              {t(msg('host.start'))}
            </Button>
          </div>
          {/* An oral game driven by hand has no clock to shorten, so this is
              mostly the year: as a clue, it is the one that helps a room talking. */}
          <LobbyOptions
            options={session.lobbyOptions}
            onChange={(next) => socket?.emit('host:setOptions', { hostToken, ...next })}
          />
        </div>
      )}

      {session.phase === 'lobby' && !session.oral && (
        <div className="host-lobby">
          <div className="stack-4" style={{ alignItems: 'center' }}>
            {/* The room's own name, when it has one: this screen faces a room
                that may have several going at once, and "Blind test infini" on
                four televisions is four screens nobody can tell apart. */}
            {session.name && <p className="play-label">{session.name}</p>}
            <p className="play-label">{t(msg('host.joinWithCode'))}</p>
            <p className="host-bigcode">{code}</p>
            {/* The second half of the same sentence as the code. Only this screen
                is ever sent it — see `SessionView.password`. */}
            {session.password && (
              <p className="play-note">
                {t(msg('room.password'))} : <strong>{session.password}</strong>
              </p>
            )}
            <p className="play-note">{url}</p>
          </div>

          <div className="stack-4" style={{ alignItems: 'center' }}>
            <p className="play-label">{t(msg('play.playerCount', { count: session.players.length }))}</p>
            <ul className="player-chips">
              {session.players.map((player) => (
                <li key={player.id} className={player.connected ? '' : 'away'}>
                  {player.name}
                  {/* Kicking exists for the misclick and the stray phone, so it lives
                      here in the lobby, not on the score strip mid-game. */}
                  <button
                    type="button"
                    className="chip-kick"
                    aria-label={t(msg('host.remove', { name: player.name }))}
                    title={t(msg('host.remove', { name: player.name }))}
                    onClick={() => socket?.emit('host:kick', { hostToken, playerId: player.id })}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            {/*
              Playing here, or only presenting.

              Both are ordinary ways to run an evening and neither is the obvious
              default: a laptop under a projector with six phones in the room is
              a television, and the same laptop on a kitchen table with nobody
              else there is a player. So it is asked rather than assumed, and it
              is asked in the lobby, where the answer is actually knowable.

              Taking the seat away is a kick rather than a quiet unmount. The
              server keeps a seat through a disconnection on purpose - that is
              what stops a locked phone losing its score - so leaving the panel
              behind would leave this screen sitting in the player list as an
              absent player, and the room would be waiting for it.
            */}
            <div className="stack-2" style={{ alignItems: 'center', textAlign: 'center' }}>
              <p className="play-label">{t(msg('host.seatPick'))}</p>
              <div className="host-seat-pick">
                <Button variant={solo ? 'primary' : 'ghost'} onClick={() => setSolo(true)}>
                  {t(msg('host.seatPlaying'))}
                </Button>
                <Button
                  variant={solo ? 'ghost' : 'primary'}
                  onClick={() => {
                    setSolo(false);
                    const seat = localStorage.getItem(`kune.player.${code}.id`);
                    if (seat) socket?.emit('host:kick', { hostToken, playerId: seat });
                  }}
                >
                  {t(msg('host.seatScreen'))}
                </Button>
              </div>
              <p className="play-note">{t(msg(solo ? 'host.soloSeat' : 'host.seatHint'))}</p>
            </div>

            <Button
              variant="primary"
              size="lg"
              disabled={session.players.length === 0}
              onClick={() => socket?.emit('host:start', { hostToken })}
            >
              {t(msg('host.start'))}
            </Button>
          </div>

          {/*
            Which screen is the television, asked once the room exists.

            It cannot be asked any earlier: the answer is a device, and until the
            devices have connected and said their names there is nothing to point
            at. It appears only for a game that asked for one screen, because
            otherwise every screen is the stage and the question has no meaning.
          */}
          {session.tvOnly && (
            <div className="stack-4" style={{ alignItems: 'center' }}>
              <p className="play-label">{t(msg('host.tvPick'))}</p>
              <div className="tv-picker">
                <Chip
                  active={session.tvPlayerId === null}
                  onClick={() => socket?.emit('host:setTv', { hostToken, playerId: null })}
                >
                  📺 {t(msg('host.tvThisScreen'))}
                </Chip>
                {session.players.map((player) => (
                  <Chip
                    key={player.id}
                    active={session.tvPlayerId === player.id}
                    onClick={() => socket?.emit('host:setTv', { hostToken, playerId: player.id })}
                  >
                    {player.name}
                  </Chip>
                ))}
              </div>
              <p className="play-note">{t(msg('host.tvHint'))}</p>
            </div>
          )}

          <LobbyOptions
            options={session.lobbyOptions}
            onChange={(next) => socket?.emit('host:setOptions', { hostToken, ...next })}
          />
        </div>
      )}

      {/*
        The stage, from the lobby on.

        In the lobby it is only a place for the clip player to be built: a
        box-less wrapper with nothing visible in it. Building the player is a
        script, an iframe and a handshake with YouTube, and done at the first
        round it came out of that round's listening time, with the clock
        already running. The wrapper is the same element once the game starts,
        so the iframe inside it is never moved, which would reload it.
      */}
      {(session.phase === 'lobby' || (session.phase === 'playing' && round)) && (
        <div className={round ? 'host-stage' : 'host-stage is-waiting'}>
          {/* Mounted only when this screen is the one presenting: with the
              television being somebody's phone, playing the clip here as well
              would put the same song in the room twice, a second apart. And
              kept through rounds of other kinds, so the next clip finds it built. */}
          {isStage && session.blindtest && (
            <BlindtestAudio
              code={blindtestCode}
              payload={round?.payload}
              phase={round?.phase ?? ''}
              answerMs={round?.answerMs}
              revealMs={round?.revealMs}
              next={round?.next}
              /**
               * A clip that cannot play is not a round, so move on.
               *
               * Only the host does this, and only while guessing: the host owns
               * the clock, and letting every player screen advance on its own
               * error would race several skips against each other. On the
               * reveal the answer is already up, so there is nothing to rescue
               * and cutting it short would only look like a glitch.
               */
              onUnplayable={() => {
                if (round && round.phase !== 'reveal') socket?.emit('host:advance', { hostToken });
              }}
            />
          )}

          {round &&
            (round.phase === 'reveal' ? (
              <div className="host-stage-content">
                {/* The picture stays up next to its answer: on a reveal round the
                    thing everyone was staring at is the point of the moment. */}
                {isStage && <HostMedia round={round} serverNow={serverNow} revealed />}
                <p className="play-label">{t(msg('play.answer'))}</p>
                <p className="host-answer">{round.answers.map((answer) => answer.value).join(' · ')}</p>
                {/* On an estimation the guesses ARE the reveal: the whole room wants
                    to see who said what and by how much they missed. */}
                {round.kind === 'estimation' && session.reveal?.guesses && session.reveal.guesses.length > 0 && (
                  <ul className="guess-list">
                    {session.reveal.guesses.map((guess, index) => (
                      <li key={guess.playerId} className={index === 0 ? 'closest' : undefined}>
                        <span className="score-name">{guess.name}</span>
                        <span className="tabular">{guess.value.toLocaleString(locale)}</span>
                        <span className="guess-delta">
                          {guess.delta === 0
                            ? t(msg('play.exact'))
                            : guess.delta > 0
                              ? `+${guess.delta.toLocaleString(locale)}`
                              : guess.delta.toLocaleString(locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="play-note">{round.title}</p>
                {/*
                  How hard it was, in the small print.

                  Worth saying and not worth saying loudly: a room that has just
                  been beaten by a clip wants to know whether it was beaten by an
                  obscure one, and a room that walked it wants the same. Under
                  the answer rather than beside it, so it can never be read as
                  part of the answer.
                */}
                {session.reveal?.difficulty !== undefined && (
                  <p className="play-note host-difficulty">
                    {t(msg('play.difficulty', { value: session.reveal.difficulty }))}
                  </p>
                )}
                {/*
                  The one moment a wrong generated answer can be caught.

                  A round drawn by the model is kept in the shared library once it
                  has been played, so the catalogue grows out of what rooms have
                  actually heard. The reveal is also the only time anybody is in a
                  position to say the answer is wrong - the room has just heard the
                  clip and read what it was supposed to be - and before this there
                  was nowhere to put that. The button is here and not on the phones
                  because the catalogue is everybody's and the host is the one
                  person in the room already arbitrating.

                  It disappears once pressed, because the server drops
                  `libraryCode` from the view the moment the entry is gone.
                */}
                {session.reveal?.libraryCode && (
                  <div className="host-flag">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setFlagged(session.reveal?.roundId ?? '');
                        socket?.emit('host:flagRound', { hostToken });
                      }}
                    >
                      {t(msg('host.flagWrong'))}
                    </Button>
                    <p className="play-note">{t(msg('host.flagHint'))}</p>
                  </div>
                )}
                {!session.reveal?.libraryCode && flagged === session.reveal?.roundId && (
                  <p className="play-note">{t(msg('host.flagged'))}</p>
                )}
              </div>
            ) : (
              <div className="host-stage-content">
                {isStage && <HostMedia round={round} serverNow={serverNow} />}
                {/* No deadline, no countdown: an oral round shows a nought otherwise. */}
                {round.phaseEndsAt !== null && (
                  /* The huge countdown owns the screen only when nothing else is on
                     it. Beside a picture or a grid it becomes a corner detail, or it
                     takes the room the thing being guessed needs. */
                  <p className={`host-timer tabular ${round.kind === 'blindtest' ? '' : 'compact'}`}>{remaining}</p>
                )}
                {/* Only real prompts go on the television. With none, the useful thing
                    to say is how much there is to find, not a row of separators. */}
                <p className="host-prompt">
                  {prompts.length > 0
                    ? prompts.join(' · ')
                    : t(msg('host.answersToFind', { count: round.answers.length }))}
                </p>
                {/* The song's year, when the room plays with it as a clue. See `SessionConfig.year`. */}
                {round.yearClue !== undefined && (
                  <p className="host-prompt">📅 {t(msg('play.yearClue', { year: round.yearClue }))}</p>
                )}
                {round.phase === 'study' && <p className="play-note">{t(msg('host.memorising'))}</p>}
                {session.oral && round.phase === 'answering' && <p className="play-note">{t(msg('host.yourTurn'))}</p>}
                {/*
                  Who has the buzzer, on the one screen the whole room is looking at.

                  The name is the point rather than the fact: everybody heard a
                  buzz, nobody can tell whose phone it was, and a race that does not
                  announce its winner out loud is a race the table has to settle by
                  asking. Read from `session.round`, which the host receives too —
                  `hostRound` carries the answers and nothing about the race.
                */}
                {round.phase === 'answering' && session.round?.buzz?.holderName && (
                  <p className="host-buzz">🔔 {session.round.buzz.holderName}</p>
                )}
              </div>
            ))}
        </div>
      )}

      {session.phase === 'playing' && round && (
        <>
          {/*
            Stopped, and saying so.

            A clock that has simply gone is indistinguishable from a clock that
            has broken, and the host is the one person who knows which. Said on
            this screen because it is the one facing the room.
          */}
          {round.held && <p className="host-held">⏸ {t(msg('host.heldNote'))}</p>}

          {/*
            Correcting what the answer actually is.

            Offered at any point in the round rather than only at the reveal,
            because a wrong answer is usually spotted while people are still
            typing at it — and correcting it then is the difference between a
            round the room argues about and one it simply plays. The clock is
            stopped on open: without that, typing a correction is a race against
            an auto-advance.

            Admin only, and the check is doubled on purpose. This decides what
            is *drawn*; the server decides what is honoured, from the role on
            the session rather than from anything this screen says.
          */}
          {canCorrect && round.libraryCode && formOpen && correcting && (
            <form
              className="host-correct"
              onSubmit={(event) => {
                event.preventDefault();
                const fields = Object.entries(correcting).map(([key, field]) => ({
                  key,
                  value: field.value,
                  // Split here rather than on the server: the server takes a
                  // list, and how a screen collects one is the screen's business.
                  aliases: field.aliases
                    .split('\n')
                    .map((alias) => alias.trim())
                    .filter((alias) => alias.length > 0)
                }));
                // Blank or unparseable is "leave it alone", not zero: the server
                // takes only the keys it is sent.
                const seconds = Object.fromEntries(
                  Object.entries(clip ?? {})
                    .map(([key, value]) => [key, Number(value)] as const)
                    .filter(([, value]) => Number.isFinite(value) && value >= 0)
                );
                const rating = Number(difficulty);
                socket?.emit('host:correctRound', {
                  hostToken,
                  roundId: correctingRound,
                  fields,
                  clip: seconds,
                  // Blank is "leave it as it is", which is not zero: zero is a
                  // real claim about a clip, and it says everybody knows it.
                  difficulty: difficulty.trim() === '' || !Number.isFinite(rating) ? undefined : rating,
                  // Only a real move: resending the genre it has changes nothing.
                  category: genre && genre !== round.category ? genre : undefined
                });
                setCorrecting(null);
                setClip(null);
                setDifficulty('');
                setGenre('');
                socket?.emit('host:holdRound', { hostToken, hold: false });
              }}
            >
              {round.answers.map((answer) => (
                <div className="host-correct-field" key={answer.key}>
                  <label>
                    <span className="play-label">{fieldText(t, answer.label)}</span>
                    <input
                      className="host-correct-input"
                      value={correcting[answer.key]?.value ?? ''}
                      onChange={(event) =>
                        setCorrecting((current) => ({
                          ...current,
                          [answer.key]: { value: event.target.value, aliases: current?.[answer.key]?.aliases ?? '' }
                        }))
                      }
                    />
                  </label>
                  {/*
                    And everything else that counts as that answer.

                    The matcher already forgives accents, case, punctuation and a
                    typo or two, so this is for the answers that are simply a
                    different name: the French title and the original, the band
                    and the singer, an anime and the three letters everybody
                    calls it by. One per line, as many as the room can think of.
                  */}
                  <label>
                    <span className="play-note">{t(msg('host.correctAliases'))}</span>
                    <textarea
                      className="host-correct-input"
                      rows={2}
                      value={correcting[answer.key]?.aliases ?? ''}
                      onChange={(event) =>
                        setCorrecting((current) => ({
                          ...current,
                          [answer.key]: { value: current?.[answer.key]?.value ?? '', aliases: event.target.value }
                        }))
                      }
                    />
                  </label>
                </div>
              ))}
              {genreGroups.length > 0 && (
                <label className="host-correct-difficulty">
                  <span className="play-label">{t(msg('host.correctGenre'))}</span>
                  <select
                    className="host-correct-input"
                    value={genre}
                    onChange={(event) => setGenre(event.target.value)}
                  >
                    {/* A genre this screen does not know still shows, as it is. */}
                    {round.category && !listedGenre && <option value={round.category}>{currentGenreName}</option>}
                    {!round.category && <option value="">-</option>}
                    {genreGroups.map((group) => (
                      <optgroup key={group.section.id} label={group.section.label}>
                        {group.genres.map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              )}
              <label className="host-correct-difficulty">
                <span className="play-label">{t(msg('host.correctDifficulty'))}</span>
                <input
                  className="host-correct-input tabular"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={difficulty}
                  onChange={(event) => setDifficulty(event.target.value)}
                />
              </label>
              {/*
                The window, for a round that opens in the wrong place.

                Shown for every kind whose payload has one rather than gated on
                the kind by name: the keys are read off the payload above, so a
                round without them simply renders no boxes.
              */}
              {clip && CLIP_KEYS.some((key) => key in clip) && (
                <fieldset className="host-correct-clip">
                  <legend className="play-label">{t(msg('host.correctClip'))}</legend>
                  {CLIP_FIELDS.map((field) => (
                    <label key={field.key}>
                      <span className="play-note">
                        {t(msg(field.group))} · {t(msg(field.edge))}
                      </span>
                      <input
                        className="host-correct-input tabular"
                        type="number"
                        min={0}
                        value={clip[field.key] ?? ''}
                        onChange={(event) => setClip((current) => ({ ...current, [field.key]: event.target.value }))}
                      />
                    </label>
                  ))}
                </fieldset>
              )}
              <p className="play-note">{t(msg('host.correctNote'))}</p>
              <div className="host-correct-actions">
                <Button type="submit" variant="primary" size="sm">
                  {t(msg('host.correctSave'))}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCorrecting(null);
                    setClip(null);
                    setDifficulty('');
                    setGenre('');
                    socket?.emit('host:holdRound', { hostToken, hold: false });
                  }}
                >
                  {t(msg('host.correctCancel'))}
                </Button>
              </div>
            </form>
          )}

          <div className="host-bottom">
            {/* Nobody scored anything in an oral game, so the strip would be a row of
                zeros at best and empty at worst. */}
            {!session.oral && (
              <ul className="score-strip">
                {session.players.map((player) => (
                  <li key={player.id} className={player.connected ? '' : 'away'}>
                    <span className="score-name">{player.name}</span>
                    <span className="score-value tabular">{player.score}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="host-controls">
              {/*
                The clock, off and on.

                Any phase, because the moment a host needs it is rarely the tidy
                one: a plainly wrong answer gets noticed while people are still
                typing at it. The host's to press and not an admin's — stopping
                a game you are running is what running it is, and it changes
                nothing outside the room.
              */}
              <Button variant="ghost" onClick={() => socket?.emit('host:holdRound', { hostToken, hold: !round.held })}>
                {round.held ? `▶ ${t(msg('host.resume'))}` : `⏸ ${t(msg('host.hold'))}`}
              </Button>
              {canCorrect && round.libraryCode && !formOpen && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    // Stopped first, then opened: the other order gives the
                    // auto-advance a window to fire in.
                    socket?.emit('host:holdRound', { hostToken, hold: true });
                    setCorrecting(
                      Object.fromEntries(
                        round.answers.map((answer) => [
                          answer.key,
                          { value: answer.value, aliases: (answer.aliases ?? []).join('\n') }
                        ])
                      )
                    );
                    const payload = (round.payload ?? {}) as Record<string, unknown>;
                    setClip(
                      Object.fromEntries(
                        CLIP_KEYS.map((key) => [key, String(typeof payload[key] === 'number' ? payload[key] : 0)])
                      )
                    );
                    setDifficulty(typeof payload.difficulty === 'number' ? String(payload.difficulty) : '');
                    setGenre(round.category ?? '');
                    setCorrectingRound(round.roundId);
                  }}
                >
                  ✎ {t(msg('host.correct'))}
                </Button>
              )}
              {round.phase === 'answering' && (
                <Button
                  variant={session.oral ? 'primary' : 'secondary'}
                  onClick={() => socket?.emit('host:closeAnswers', { hostToken })}
                >
                  {t(msg(session.oral ? 'host.showAnswer' : 'host.closeAnswers'))}
                </Button>
              )}
              <Button
                variant={session.oral && round.phase === 'answering' ? 'ghost' : 'primary'}
                onClick={() => socket?.emit('host:advance', { hostToken })}
              >
                {t(msg(round.phase === 'reveal' ? 'host.next' : 'host.skip'))}
              </Button>
            </div>

            {/* Said out loud, under the buttons they duplicate. A host who never
                learns the keys keeps clicking and loses nothing. */}
            <p className="host-shortcuts">{t(msg('host.shortcuts'))}</p>
          </div>
        </>
      )}

      {/*
        Solo play's other half, mounted from the lobby onwards.

        It used to live inside the block above, which meant the seat did not
        exist until the game was running — and the game could not start, because
        starting needs a player and this screen was the only one there was. The
        panel itself still draws nothing until there is a round; what moved is
        when the chair is taken.
      */}
      {solo && <SoloAnswers code={code} />}

      {session.phase === 'finished' && session.oral && (
        <div className="host-lobby">
          <div className="stack-4" style={{ alignItems: 'center', textAlign: 'center' }}>
            <p className="play-label">{t(msg('play.finished'))}</p>
            <p className="host-prompt">{t(msg('host.playlistDone'))}</p>
            <Button variant="secondary" onClick={() => void navigate('/playlists')}>
              {t(msg('host.backToPlaylists'))}
            </Button>
          </div>
        </div>
      )}

      {session.phase === 'finished' && !session.oral && (
        <div className="host-finished">
          <p className="play-label">{t(msg('host.finalStandings'))}</p>
          <Ceremony
            players={session.players}
            awards={session.final?.awards ?? []}
            rewards={session.final?.rewards ?? []}
          />
          <Button variant="secondary" onClick={() => void navigate('/playlists')}>
            {t(msg('host.backToPlaylists'))}
          </Button>
        </div>
      )}

      {error && <p className="play-error">{t(error)}</p>}
    </div>
  );
}

/**
 * The settings the host can still change in the lobby: the limits on each
 * round's time, and what the song's year does.
 *
 * The same questions as on the launch form, asked again here because this is
 * where the host sees who turned up: a table of people who already know the
 * songs wants a faster game, or a harder one, than the one set up for strangers.
 * A time limit that cannot be felt is not offered — see `SessionView.lobbyOptions`.
 */
function LobbyOptions({
  options,
  onChange
}: {
  options: SessionView['lobbyOptions'];
  onChange: (next: { maxAnswerMs?: number | null; maxRevealMs?: number | null; year?: SessionConfig['year'] }) => void;
}) {
  if (!options) return null;
  return (
    <div className="stack-4" style={{ width: '100%', maxWidth: 360, margin: '0 auto' }}>
      <TimingLimits
        maxAnswerMs={options.maxAnswerMs}
        maxRevealMs={options.maxRevealMs}
        showAnswer={options.timed}
        showReveal={options.autoAdvance}
        onChange={onChange}
      />
      <YearSetting value={options.year} onChange={(year) => onChange({ year })} />
    </div>
  );
}

/**
 * Solo play's answer half: a second socket on the same page, seated as a
 * regular player, feeding the same RoundPanel a phone would show — minus the
 * media, which the stage above already presents. The server neither knows nor
 * cares that the host and this player share a screen.
 */
function SoloAnswers({ code }: { code: string }) {
  const { socket, connected, session, serverNow, clock } = useGameSocket();
  const { user } = useAuth();
  const { locale } = useLocale();
  const [seated, setSeated] = useState(false);

  const tokenKey = `kune.player.${code}`;

  // Re-seats on every reconnect: the token reclaims the same chair.
  useEffect(() => {
    if (!socket || !connected) return;

    socket
      .timeout(5000)
      .emitWithAck('session:join', {
        code,
        playerName: user?.login ?? 'Solo',
        playerToken: localStorage.getItem(tokenKey) ?? undefined
      })
      .then((raw: unknown) => {
        const ack = raw as JoinAck;
        if (ack.ok) {
          if (ack.playerToken) localStorage.setItem(tokenKey, ack.playerToken);
          if (ack.playerId) localStorage.setItem(`${tokenKey}.id`, ack.playerId);
          setSeated(true);
        }
      })
      .catch(() => undefined);
  }, [socket, connected, code, user, tokenKey]);

  const myId = localStorage.getItem(`${tokenKey}.id`);

  if (!seated || !session || session.phase !== 'playing' || !session.round) {
    return null;
  }

  return (
    <div className="host-solo-panel">
      <RoundPanel
        key={session.round.roundId}
        session={session}
        serverNow={serverNow}
        myId={myId}
        locale={locale}
        hidePresentation
        onSubmit={async (fieldKey, value, direct) => {
          if (!socket || !session.round) return { ok: false };
          return (await socket.timeout(5000).emitWithAck('answer:submit', {
            roundId: session.round.roundId,
            fieldKey,
            value,
            clientTime: toServerTime(clock),
            direct
          })) as AnswerAck;
        }}
        onRevealChoices={async (fieldKey) => {
          if (!socket || !session.round) return;
          await socket.timeout(5000).emitWithAck('answer:revealChoices', {
            roundId: session.round.roundId,
            fieldKey
          });
        }}
        onBuzz={async () => {
          if (!socket || !session.round) return { ok: false };
          return (await socket.timeout(5000).emitWithAck('answer:buzz', {
            roundId: session.round.roundId,
            clientTime: toServerTime(clock)
          })) as { ok: boolean; error?: string };
        }}
      />
    </div>
  );
}

/**
 * What the room actually looks at.
 *
 * This screen showed a countdown, the prompts and nothing else, so a picture round
 * had no picture anywhere but on the players' phones and a memory panel was a grid on
 * a telephone. Both are wrong: those rounds are things a room looks at together, and
 * with nobody holding a phone, as when trying a playlist out alone or playing out
 * loud, there was nothing to guess from at all.
 *
 * The host is trusted with the real payload, so the sources are used directly rather
 * than through the per-round token proxy, which exists to keep filenames away from
 * players. A blind test is the deliberate exception: its video stays hidden, because
 * this screen faces the room and the title would be sitting in the corner of it.
 */
function HostMedia({
  round,
  serverNow,
  revealed = false
}: {
  round: NonNullable<NonNullable<ReturnType<typeof useGameSocket>['session']>['hostRound']>;
  serverNow: () => number;
  revealed?: boolean;
}) {
  const payload = round.payload as {
    src?: string;
    cells?: string[];
    question?: string;
    imageUrl?: string;
    mode?: 'pixelate' | 'blur';
    intensity?: number;
    startZoom?: number;
    keepVisible?: boolean;
  };

  if (round.kind === 'quiz' || round.kind === 'estimation') {
    return (
      <div className="stack-4">
        {payload.question && <p className="host-question">{payload.question}</p>}
        {payload.imageUrl && <img className="host-image" src={payload.imageUrl} alt="" />}
      </div>
    );
  }

  if (round.kind === 'image-reveal' && payload.src) {
    /**
     * The duration comes from the phase when it has an end, and from the round's own
     * answer time when it does not. An oral round is host-driven and has no deadline,
     * and deriving the duration from that would hand over a sharp picture at once.
     */
    const duration = round.phaseEndsAt !== null ? round.phaseEndsAt - round.phaseStartAt : round.answerMs;

    return (
      <div className="host-reveal-frame">
        <RevealImage
          className="host-image"
          src={payload.src}
          mode={payload.mode ?? 'blur'}
          intensity={payload.intensity ?? 40}
          startZoom={payload.startZoom ?? 1}
          startAt={round.phaseStartAt}
          durationMs={duration}
          serverNow={serverNow}
          revealed={revealed}
        />
      </div>
    );
  }

  if (round.kind === 'image-memory') {
    // Visible while it is being memorised, and afterwards only if the host said so.
    const visible = revealed || round.phase === 'study' || payload.keepVisible === true;
    if (!visible) {
      return null;
    }

    if (payload.cells && payload.cells.length > 0) {
      return <PanelGrid cells={payload.cells} />;
    }

    if (payload.src) {
      return <img className="host-image" src={payload.src} alt="" />;
    }
  }

  return null;
}

/**
 * A panel laid out to fill the screen it is on.
 *
 * The number of columns has to come from the number of cells and the shape of the box
 * they go in, which is why `auto-fit` cannot do this: it knows a minimum cell width
 * and nothing else, so it settled on the narrowest grid it was allowed and left the
 * rows to overflow whatever was underneath.
 *
 * The box is measured rather than assumed. Deriving it from the window was the first
 * attempt and it is wrong by a lot: the stage sits under a header and above the
 * prompt and the controls, so it is far wider than tall, and using the window's ratio
 * asked for six columns where the space wanted seven and made every cell a letterbox.
 */
function PanelGrid({ cells }: { cells: string[] }) {
  const grid = useRef<HTMLUListElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);

  /**
   * The shape of the pictures, measured from the pictures.
   *
   * Guessing it was the mistake. A portrait target suits faces and mangles flags: a
   * two-to-one flag in a portrait cell shows 45% of its width, which reads as a
   * stretch and can crop away the part that identifies the country. So the cells are
   * shaped by what is in them, and the median is used rather than the mean so that
   * one oddity, and Nepal's pennant is a real one, does not drag the whole grid.
   */
  const measured = useRef(new Map<string, number>());
  const [contentAspect, setContentAspect] = useState<number | null>(null);

  function recordAspect(source: string, image: HTMLImageElement) {
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return;
    measured.current.set(source, image.naturalWidth / image.naturalHeight);

    const sorted = [...measured.current.values()].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? null;

    // Relaid out only when the median actually moves, so a panel does not reshuffle
    // once per image as fifty of them arrive.
    setContentAspect((current) =>
      median !== null && (current === null || Math.abs(median - current) / current > 0.02) ? median : current
    );
  }

  useEffect(() => {
    const element = grid.current;
    if (!element) return;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setBox({ width: rect.width, height: rect.height });
      }
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const columns = panelColumns(cells.length, box, contentAspect);
  const rows = Math.ceil(cells.length / columns);

  return (
    <ul
      ref={grid}
      className="host-panel-grid"
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`
      }}
    >
      {cells.map((cell, index) => (
        <li key={`${cell}-${index}`}>
          <img
            src={cell}
            alt=""
            // A cached image can already be decoded by the time React attaches the
            // node, and then no load event ever fires, so both paths report.
            ref={(node) => {
              if (node?.complete) recordAspect(cell, node);
            }}
            onLoad={(event) => recordAspect(cell, event.currentTarget)}
          />
          <span className="panel-grid-number">{index + 1}</span>
        </li>
      ))}
    </ul>
  );
}

/** Used only until the pictures have reported their own shape. */
const ASSUMED_CELL_ASPECT = 3 / 4;

/** Beyond a dozen across, a face on a television stops being a face. */
const MAX_PANEL_COLUMNS = 12;

/** Deliberately small: a ragged last row is untidy, badly shaped cells are worse. */
const EMPTY_SLOT_COST = 0.015;

/**
 * How many across, chosen so a cell is about the shape of the pictures in it.
 *
 * Every count is tried and the one whose cells come closest to the content's own shape
 * wins. Matching the shape is what removes the need to crop at all: a grid of flags
 * lands on wide cells, a grid of faces on tall ones, and either way the picture very
 * nearly fills its cell without losing anything.
 *
 * Measuring the box is safe here, but it was not always: while the pictures were in
 * the flow they set their own rows' height, so a narrow grid was a tall grid, a tall
 * grid asked for fewer columns, and two columns was a stable answer the layout could
 * not climb out of. Taking the images out of the flow is what makes the box
 * independent of this decision, and therefore safe to measure.
 */
function panelColumns(
  count: number,
  box: { width: number; height: number } | null,
  contentAspect: number | null
): number {
  if (count <= 1) return 1;
  if (!box) {
    // One frame before the first measurement: near enough, and never wrong enough to
    // be seen.
    return Math.min(count, count <= 12 ? 5 : 10);
  }

  const target = contentAspect ?? ASSUMED_CELL_ASPECT;

  let best = 1;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let columns = 1; columns <= Math.min(count, MAX_PANEL_COLUMNS); columns += 1) {
    const rows = Math.ceil(count / columns);
    const aspect = box.width / columns / (box.height / rows);

    // Compared as a ratio rather than a difference, so being half as wide as the
    // target counts the same as being twice as wide. A small charge per empty slot
    // breaks near-ties towards a layout that fills its last row, without letting a
    // tidy grid of badly shaped cells win outright.
    const score = Math.abs(Math.log(aspect / target)) + (columns * rows - count) * EMPTY_SLOT_COST;

    if (score < bestScore) {
      best = columns;
      bestScore = score;
    }
  }

  return best;
}
