import {
  ERROR_REASONS,
  MAX_DEATHS,
  OUTCOME_TITLES,
  PLAYER_ID,
  effectiveStats,
  examineCharacterText,
  hotspotActionText,
  hotspotUsable,
  itemUseText,
  type ClientPlayerAction,
  type Hotspot,
  type Item,
  type Character,
  type TradeAction,
  type TurnVia,
} from '@adventure/shared'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { craftItems, ensureOrientation, playerAction, takeTurn, tradeItem } from '../api'
import { LoadingScreen } from '../components/LoadingScreen'
import { NEW_GAME_WRITTEN, forgetNewAdventure, isNewAdventure } from '../lib/newGame'
import { lazyWithReload } from '../lib/chunkReload'
import { Spinner } from '../components/Spinner'
import { CombatControls } from '../components/combat/CombatControls'
import { DeathScreen, FightOverCard } from '../components/combat/CombatOutcome'
import type { EndView } from '../components/ending/EndingFlow'
import { SoundMenu } from '../components/SoundMenu'
import { CombatOverlay, HP_PLATE_LIFT } from '../components/combat/CombatOverlay'
import { HpBar } from '../components/combat/HpBar'
import { JournalButton, JournalSheet, ObjectiveToasts, QuestIntro } from '../components/game/Journal'
import { PhoneSceneBar, SceneCueStrip, SceneReturnButton, TranscriptTopBar } from '../components/game/PhoneTranscript'
import { PlayerPanel } from '../components/game/PlayerPanel'
import { LookButton, PlayerButton, PlayerSheet } from '../components/game/PlayerSheet'
import { ProgressCue } from '../components/game/ProgressCue'
import { SavedIndicator } from '../components/game/SavedIndicator'
import { StoryLog } from '../components/game/StoryLog'
import { TurnInput } from '../components/game/TurnInput'
import { GroundItems } from '../components/items/GroundItems'
import { Hotbar } from '../components/items/Hotbar'
import { ItemPanel } from '../components/items/ItemPanel'
import { TradePanel } from '../components/items/TradePanel'
import { CharacterCard } from '../components/scene/CharacterCard'
import { HotspotLayer } from '../components/scene/HotspotLayer'
import { Scene } from '../components/scene/Scene'
import { SpeechBubbles } from '../components/scene/SpeechBubbles'
import { useObscuredInsets } from '../components/scene/useObscuredInsets'
import { btn } from '../components/ui'
import { useAdventureLive } from '../hooks/useAdventureLive'
import { useFreshEntry } from '../hooks/useFreshEntry'
import { useGameToasts } from '../hooks/useGameToasts'
import { useSceneGate } from '../hooks/useSceneGate'
import { useKeyboardViewport, useTranscript } from '../hooks/useTranscript'
import { useThemeMusic } from '../hooks/useThemeMusic'
import { useVoiceReader } from '../hooks/useVoiceReader'
import { activeEnemies, attackWeapon, combatEnding, deathNotice, healingItems, hitFeedback, newestEntry, pickTarget, turnOrder } from '../lib/combat'
import { currentSpeech } from '../lib/dialogue'
import { draftVia, keepDraft, type TapDraft } from '../lib/draft'
import { otherModalOpen, useFocusTrap } from '../lib/focusTrap'
import { toCallError, type CallError } from '../lib/errors'
import { IDLE, pruneSelection, usingItem, type HotbarSelection } from '../lib/hotbarSelection'
import { INPUT_REJECTED_TOAST } from '../lib/notices'
import { hasObjectives, journalView, neededItems } from '../lib/objectives'
import { useOrientation } from '../lib/orientation'
import { usePhoneLayout } from '../lib/phoneLayout'
import { SCENE_CUE_TEXT, sceneChange, sceneSignature, signatureKey, strongerCue, type SceneCue } from '../lib/sceneCue'
import { hrefFor } from '../lib/route'
import { KeyProblemLink } from '../access/KeyProblemLink'
import { useNow } from '../lib/time'
import { useSettings } from '../settings/settingsContext'
import { MediaScope } from '../hooks/mediaScope'

/** Room name chip under the header: hotspot labels go below hotspots that reach into it. */
const ROOM_NAME_CHIP_PX = 40

// The end screen loads only when an adventure has ended (M8 code-split).
const EndingFlow = lazyWithReload(() => import('../components/ending/EndingFlow').then((m) => ({ default: m.EndingFlow })))

const LOG_PREF_KEY = 'fyoa.logOpen'
/** M16: the player has tapped the phone's scene to look at least once (the hint then goes). */
const LOOK_HINT_KEY = 'fyoa.lookHint'
/** M16: taps on these parts of the phone's scene are their own (they never toggle the Look highlights). */
const SCENE_CONTROLS = 'button, a, input, textarea, select, [role="dialog"], [data-testid="speech-bubble"], [data-testid="speech-chip"]'
const NO_CHARACTERS: Character[] = []
/** Matches the server's TURN_LOCK_TTL_MS: an older lock was abandoned by a server that stopped mid-step. */
const TURN_LOCK_TTL_MS = 150_000
/**
 * M20: a step is over once its save is on screen (the live adventure's logSeq passes the entry the
 * server wrote). The callable usually answers a moment before the listeners deliver its writes; on a
 * slow phone network that moment is long enough to tap the same ground item again over the stale
 * room ("not on the ground here"). If the save never shows (listener trouble), the wait ends here.
 */
const SAVE_WAIT_MS = 10_000
/** Event-handler timestamps (kept out of render). */
const clock = () => Date.now()

type Pending = { kind: 'turn' | 'action'; label: string } | null

const ACTION_LABELS: Partial<Record<ClientPlayerAction['kind'], string>> = {
  drop: 'Dropping',
  pick_up: 'Picking up',
  swap_slots: 'Swapping',
  consume: 'Using',
  combat_use_item: 'Using',
  combat_attack: 'Attacking',
  combat_defend: 'Defending',
  combat_flee: 'Trying to get away',
  equip: 'Putting it on',
  unequip: 'Taking it off',
}
/** How long hit marks and the sprite shake of a new fight entry stay up (ms). */
const HIT_FEEDBACK_MS = 1600
type Failure = { error: CallError; retry: (() => void) | null } | null

/** M17: everything on this screen shows this adventure's own pictures and themes. */
export function GameScreen({ adventureId }: { adventureId: string }) {
  return (
    <MediaScope adventureId={adventureId}>
      <GameScreenBody adventureId={adventureId} />
    </MediaScope>
  )
}

function GameScreenBody({ adventureId }: { adventureId: string }) {
  const live = useAdventureLive(adventureId)
  const orientation = useOrientation()
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Pending>(null)
  // M20: the log entry the last step wrote, until the live data has it (see SAVE_WAIT_MS).
  const [awaitSeq, setAwaitSeq] = useState<number | null>(null)
  const [failure, setFailure] = useState<Failure>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [logOpen, setLogOpen] = useState(() => localStorage.getItem(LOG_PREF_KEY) !== 'false')
  // M16: on a phone the scene fills the screen and everything else is in a full-screen transcript
  // that slides up from the Story button (lib/phoneLayout.ts decides what a phone is).
  const phone = usePhoneLayout()
  const transcript = useTranscript(adventureId)
  const storyOpen = phone && transcript.open
  const keyboard = useKeyboardViewport(storyOpen)
  // A tapped highlight's words wait in the input (phone): sent unedited they still count as the tap.
  const [draft, setDraft] = useState<TapDraft | null>(null)
  const changeText = useCallback((value: string) => {
    setText(value)
    setDraft((d) => keepDraft(d, value))
  }, [])
  const liveAdventure = live.adventure
  const liveSeq = liveAdventure?.logSeq ?? 0
  if (awaitSeq !== null && liveSeq > awaitSeq) {
    setAwaitSeq(null)
    setPending(null)
  }
  useEffect(() => {
    if (awaitSeq === null) return
    const t = setTimeout(() => {
      setAwaitSeq(null)
      setPending(null)
    }, SAVE_WAIT_MS)
    return () => clearTimeout(t)
  }, [awaitSeq])
  /** End a step: at once, or (it wrote log entry `n`) once that save has arrived. */
  function settle(n: number | null | undefined) {
    if (n === null || n === undefined) setPending(null)
    else setAwaitSeq(n)
  }
  // M10 scene gate: a new room (or a change of who is in it) appears only once its pictures, the
  // opening line's voice and the theme of whoever is present have settled; until then the old
  // scene stays under a veil with inputs off. The first scene waits behind the loading screen.
  const [openedFresh] = useState(() => ({ at: Date.now() }))
  const [createdHere] = useState(() => isNewAdventure(adventureId))
  const readOpening = !!liveAdventure && liveAdventure.logSeq === 1 && openedFresh.at - liveAdventure.updatedAtMs < 120_000
  // M14: a brand-new adventure's loading screen shows the title and the opening to read while the
  // pictures are drawn; when it was just made in this tab, the game appears when the player taps
  // "Start playing" (so nobody is pulled away mid-sentence). Any reopening (reload, the saves list,
  // back from settings) appears by itself, as before.
  const freshStart = createdHere || readOpening
  const [started, setStarted] = useState(false)
  const awaitStart = createdHere && !started
  const start = useCallback(() => {
    forgetNewAdventure(adventureId)
    setStarted(true)
  }, [adventureId])
  const gate = useSceneGate({ adventureId, live, orientation, readOpening, holdFirst: awaitStart })
  // M14: everything drawn follows the scene on screen, the adventure too: while the next scene is
  // held back, its fight, numbers, items and ending are held back with it.
  const { adventure, room, characters, fallen, turns } = gate
  const now = useNow(5000)
  const { settings } = useSettings()
  const outlineHotspots = settings.display.hotspots === 'outlined'

  // M4 scene interactions: who the next line is addressed to, whose card is open, the Look
  // toggle for hidden hotspots, and speech bubbles the player closed.
  const [addresseeId, setAddresseeId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lookMode, setLookMode] = useState(false)
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set())
  // M5 hotbar: selected item (select-to-use), combine and move modes.
  const [rawSelection, setSelection] = useState<HotbarSelection>(IDLE)
  const hotbar = useMemo(() => adventure?.player.hotbar ?? [], [adventure])
  const selection = pruneSelection(rawSelection, hotbar)
  const using = usingItem(selection, hotbar)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  // Phone: the notch above and the Story button below hide parts of the scene (M16).
  const phoneTopRef = useRef<HTMLDivElement>(null)
  const storyBarRef = useRef<HTMLDivElement>(null)
  const screenShown = live.status === 'ready' && !!live.adventure && gate.revealed
  const insets = useObscuredInsets(sceneRef, phone ? [phoneTopRef, storyBarRef] : [headerRef, sheetRef], `${screenShown}:${phone}`)
  useFocusTrap(sheetRef, storyOpen && screenShown)
  const addressee = characters.find((c) => c.id === addresseeId) ?? null
  const selected = characters.find((c) => c.id === selectedId) ?? null
  const slotOf = useMemo(() => Object.fromEntries((room?.slots ?? []).flatMap((s) => (s.characterId ? [[s.characterId, s.id]] : []))) as Record<string, string>, [room])
  // Never a bubble before its sprite (M10): characters whose picture has not settled wait.
  const speech = useMemo(
    () => currentSpeech(turns).filter((l) => !dismissed.has(l.key) && l.characterId !== selectedId && !gate.unsettled.has(l.characterId)),
    [turns, dismissed, selectedId, gate.unsettled],
  )
  // M10: a hotspot whose action was taken stops being highlighted or tappable (stored on the room
  // by takeTurn; hidden here the moment it is tapped, and shown again if that turn fails).
  const [tappedHotspots, setTappedHotspots] = useState<ReadonlySet<string>>(() => new Set())
  const hotspots = useMemo(() => (room ? room.hotspots.filter((h) => hotspotUsable(room, h) && !tappedHotspots.has(`${room.id}:${h.id}`)) : []), [room, tappedHotspots])
  const closeCard = useCallback(() => setSelectedId(null), [])
  // M21: the trade panel (opened from a trader's card or the sheet's Trade chip) and what the last
  // refused trade said.
  const [tradeId, setTradeId] = useState<string | null>(null)
  const [tradeNote, setTradeNote] = useState<string | null>(null)
  const trader = characters.find((c) => c.id === tradeId) ?? null
  const closeTrade = useCallback(() => {
    setTradeId(null)
    setTradeNote(null)
  }, [setTradeId, setTradeNote])
  const openTrade = (characterId: string) => {
    setSelectedId(null)
    setTradeNote(null)
    setTradeId(characterId)
  }

  // M6 combat: chosen target (else the first enemy), what Attack swings, hit feedback of the
  // entry that just arrived, the death screen and the fight-over card (dismissed per entry).
  const combat = adventure?.combat ?? null
  const enemies = useMemo(() => activeEnemies(combat, characters), [combat, characters])
  const [targetId, setTargetId] = useState<string | null>(null)
  const target = pickTarget(enemies, targetId)
  const fresh = useFreshEntry(turns, live.status === 'ready' && gate.revealed, HIT_FEEDBACK_MS)
  const marks = useMemo(() => hitFeedback(fresh), [fresh])
  const spriteEffects = useMemo(() => Object.fromEntries(marks.filter((m) => m.kind !== 'miss' && m.targetId !== PLAYER_ID).map((m) => [m.targetId, 'hit-shake'])), [marks])
  const newest = newestEntry(turns)
  const death = deathNotice(newest)
  const ending = combatEnding(newest)
  // Remembered per adventure on this device, so a reload does not show "You fell" again.
  const [dismissedEntry, setDismissedEntry] = useState<number | null>(() => readDismissed(adventureId))
  // M7: the end screen opens by itself on an ended adventure (also when resumed from the saves);
  // closing it leaves the story readable with a small ended card in the sheet.
  const [endView, setEndView] = useState<EndView>('ending')
  const enemyIds = useMemo(() => new Set(enemies.map((e) => e.id)), [enemies])
  const charNames = useMemo(() => Object.fromEntries([...characters, ...fallen].map((c) => [c.id, c.name])), [characters, fallen])
  // M8 character voices: new lines are read aloud in order (a brand-new adventure's opening too),
  // from the moment their scene is revealed (M10).
  const voice = useVoiceReader({
    adventureId,
    turns,
    ready: live.status === 'ready' && !!adventure && gate.revealed,
    roomId: room?.id ?? null,
    readOpening,
  })
  // M14: with voices on, a bubble appears the moment its voice starts (or at once if it cannot).
  const bubbles = useMemo(() => speech.filter((l) => !voice.waiting(l)), [speech, voice])
  // The loading screen's bar only moves forward (more things to wait for can turn up as data arrives).
  const [loadingProgress, setLoadingProgress] = useState(0)
  if (!gate.revealed && gate.progress > loadingProgress) setLoadingProgress(gate.progress)

  // M9 character themes: who is here, whose theme is ready, fights, the end of the story.
  const fighting = useMemo(() => (combat ? new Set(enemies.map((e) => e.id)) : null), [combat, enemies])
  // Nothing plays behind the loading screen (M14): the theme player meets nobody until the reveal.
  const theme = useThemeMusic({ characters: gate.revealed ? characters : NO_CHARACTERS, turns, fighting, ended: adventure?.status === 'ended' })

  // M11 objectives: the journal, quest toasts for entries that arrive while playing, the main
  // quest shown once on a new adventure's first scene, and the hotbar items a quest needs.
  const [journalOpen, setJournalOpen] = useState(false)
  const closeJournal = useCallback(() => setJournalOpen(false), [setJournalOpen])
  // M12: the player view sheet, and toasts for quest changes, number changes, spent items and a rejected input.
  const [playerOpen, setPlayerOpen] = useState(false)
  // M22: why the last Remove on the You page was refused (shown in the sheet, which covers the story).
  const [wearNote, setWearNote] = useState<string | null>(null)
  const closePlayer = useCallback(() => {
    setPlayerOpen(false)
    setWearNote(null)
  }, [setPlayerOpen, setWearNote])
  const { toasts, push: pushToast } = useGameToasts(turns, live.status === 'ready' && gate.revealed)
  const needed = useMemo(() => neededItems(adventure), [adventure])
  const [introSeen, setIntroSeen] = useState(() => readFlag(introKey(adventureId)))
  const showIntro =
    !introSeen && (createdHere || readOpening) && !!adventure && adventure.status === 'active' && adventure.turn === 0 && adventure.objectives.some((o) => o.kind === 'primary') && gate.revealed
  // Once per adventure on this device: remembered as soon as it is shown (on a phone: once the
  // transcript that holds it is open, M16).
  const introOnScreen = showIntro && (!phone || storyOpen)
  useEffect(() => {
    if (introOnScreen) writeFlag(introKey(adventureId))
  }, [introOnScreen, adventureId])

  // M16 (phone): a change of scene worth a look while the transcript covers it (a fight, a new
  // place, someone arriving) puts a cue on its "back to the scene" button until the player looks.
  // It follows the scene on screen (the gate), so the cue comes when the new scene is revealed.
  const castIds = useMemo(() => characters.map((c) => c.id), [characters])
  const roomId = room?.id ?? null
  const fightOn = !!combat
  const signature = useMemo(() => sceneSignature(roomId, castIds, fightOn), [roomId, castIds, fightOn])
  const sigKey = signatureKey(signature)
  const [seenScene, setSeenScene] = useState(() => ({ key: sigKey, signature, revealed: gate.revealed }))
  const [cue, setCue] = useState<SceneCue | null>(null)
  if (seenScene.key !== sigKey || seenScene.revealed !== gate.revealed) {
    setSeenScene({ key: sigKey, signature, revealed: gate.revealed })
    if (storyOpen && seenScene.revealed && gate.revealed) setCue((c) => strongerCue(c, sceneChange(seenScene.signature, signature)))
  }
  if (!storyOpen && cue) setCue(null)
  // A new place on a phone starts without highlights (they belonged to the last scene).
  const [lookRoomId, setLookRoomId] = useState(roomId)
  if (lookRoomId !== roomId) {
    setLookRoomId(roomId)
    if (phone) setLookMode(false)
  }
  // Something new in the story while the transcript was closed: a dot on the Story button.
  const newestN = turns.at(-1)?.n ?? -1
  const [seenN, setSeenN] = useState<number | null>(null)
  if (gate.revealed && (seenN === null || (storyOpen && seenN !== newestN))) setSeenN(newestN)
  const [lookHintSeen, setLookHintSeen] = useState(() => readFlag(LOOK_HINT_KEY))
  // The tap that closed the character card does not also switch the highlights on.
  const cardOpenAtDown = useRef(false)

  // Escape (and the browser's Back, useTranscript) closes the phone transcript, unless something
  // inside it or above it takes that Escape (a sheet, the sound menu, the input's chips).
  const hideTranscript = transcript.hide
  useEffect(() => {
    if (!storyOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const el = sheetRef.current
      if (!el || otherModalOpen(el) || el.querySelector('[aria-expanded="true"]')) return
      hideTranscript()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [storyOpen, hideTranscript])

  useEffect(() => localStorage.setItem(LOG_PREF_KEY, String(logOpen)), [logOpen])
  // A weapon picked for a fight is not meant for the next typed line: entering or leaving a fight
  // clears the hotbar selection (otherwise "burn the hay" after a fight would be "use the hatchet").
  // (Adjusted during render, React's pattern for state that follows a prop change.)
  const inCombat = !!combat
  const [wasInCombat, setWasInCombat] = useState(inCombat)
  if (wasInCombat !== inCombat) {
    setWasInCombat(inCombat)
    setSelection(IDLE)
  }

  // A room opened in an orientation it has no background for yet (rotated device, other
  // screen): ask the server to queue that variant (generated by the M3 asset trigger, with the
  // room's scars replayed onto it). Meanwhile the Scene shows the other orientation's picture.
  // Saves from before the image pipeline have visible images without asset ids: the same call
  // repairs them.
  // (Live data, not the scene on screen: the scene gate may be waiting for exactly this picture.)
  const liveRoom = live.room
  const variant = liveRoom ? liveRoom.background.variants[orientation] : undefined
  const missingVariant = variant === null
  const missingIds = !!variant && (!variant.assetId || variant.scars.some((s) => !s.assetId) || live.characters.some((c) => !c.sprite.assetId))
  const needsImages = missingVariant || missingIds
  const liveStatus = liveAdventure?.status
  useEffect(() => {
    if (!needsImages || liveStatus !== 'active') return
    ensureOrientation({ adventureId, orientation }).catch((err) => console.warn('ensureOrientation failed', err))
  }, [adventureId, orientation, needsImages, liveRoom?.id, liveStatus])

  /**
   * Play a story turn. `fromInput`: the text was sent from the input box (typed, or a phone tap's
   * words sent from there, M16), so the box is emptied once it is played.
   */
  async function submitTurn(input: string, via?: TurnVia, fromInput = false) {
    if (!adventure) return
    const tappedRoom = room?.id ?? null
    // M10: a hotspot whose action is played stops being highlighted at once (shown again if the
    // turn fails). On a phone this is when its words are sent, not when it was tapped (M16).
    if (via?.kind === 'hotspot' && room) {
      const h = room.hotspots.find((x) => x.id === via.hotspotId)
      if (h && hotspotUsable(room, h)) setTappedHotspots((cur) => new Set(cur).add(`${room.id}:${h.id}`))
    }
    setPending({ kind: 'turn', label: input })
    setFailure(null)
    setNotice(null)
    let wrote: number | null = null
    try {
      const res = await takeTurn({ adventureId, text: input, orientation, expectedTurn: adventure.turn, ...(via ? { via } : {}) })
      if (res.rejected) {
        // M12: the storyteller refused the input (it declared an outcome or gave orders). Nothing
        // changed on the server; the text stays in the box to be reworded, and a tapped hotspot is
        // offered again.
        pushToast(INPUT_REJECTED_TOAST, 'warn')
        if (via?.kind === 'hotspot' && tappedRoom) untapHotspot(`${tappedRoom}:${via.hotspotId}`)
        return
      }
      if (fromInput || (via?.kind !== 'hotspot' && via?.kind !== 'examine')) {
        setText((current) => (current.trim() === input ? '' : current))
        setDraft((d) => (d && d.text.trim() === input ? null : d))
      }
      if (via?.kind === 'reply') setAddresseeId((cur) => (cur === via.characterId ? null : cur))
      // An item use is done once played; the player picks it again for another go.
      if (via?.kind === 'use') setSelection((cur) => (cur.mode === 'use' && cur.itemId === via.itemId ? IDLE : cur))
      setSavedAt(clock())
      wrote = res.n
    } catch (err) {
      fail(err, () => void submitTurn(input, via, fromInput))
      // The tapped hotspot was not used after all: offer it again.
      if (via?.kind === 'hotspot' && tappedRoom) untapHotspot(`${tappedRoom}:${via.hotspotId}`)
    } finally {
      settle(wrote)
    }
  }

  /**
   * A step that failed. M20: "a step is still being played" (another window, or a double send) is a
   * warning toast, not an error box; nothing was changed and the input keeps its text.
   */
  function fail(err: unknown, again: () => void) {
    const error = toCallError(err)
    if (error.reason === ERROR_REASONS.turnInProgress) {
      pushToast(error.message, 'warn')
      return
    }
    setFailure({ error, retry: error.retryable ? again : null })
  }

  function untapHotspot(key: string) {
    setTappedHotspots((cur) => {
      const next = new Set(cur)
      next.delete(key)
      return next
    })
  }

  /**
   * Typed text: uses the selected item if there is one (on the addressee, if talking to
   * someone), else addressed to a character if one was picked (bubble Reply / card Talk).
   */
  function submitTyped(input: string) {
    // M16: the words of a tap (phone), sent as they were put in: still that tap.
    const tapped = draftVia(draft, input, using?.id ?? null)
    if (tapped) {
      void submitTurn(input, tapped, true)
      return
    }
    if (using) {
      void submitTurn(input, { kind: 'use', itemId: using.id, ...(addressee ? { characterId: addressee.id } : {}) })
      return
    }
    void submitTurn(input, addressee ? { kind: 'reply', characterId: addressee.id } : undefined)
  }

  /**
   * M16: slide the phone transcript up. `focus`: the input (Reply, Talk: the keyboard comes up) or
   * the transcript itself (no keyboard: the player reads, sends or taps the box to edit). Called
   * from the player's tap, so the focus happens during that gesture (iOS needs that).
   */
  function openStory(focus: 'input' | 'dialog') {
    transcript.show()
    const el = focus === 'input' ? inputRef.current : sheetRef.current
    el?.focus({ preventScroll: true })
  }

  /** M16 (phone): a tap's words go into the input, not straight into the story. */
  function insertTap(words: string, via: TurnVia) {
    setText(words)
    setDraft({ text: words, via })
    openStory('dialog')
  }

  function talkTo(characterId: string) {
    setAddresseeId(characterId)
    setSelectedId(null)
    if (phone) {
      openStory('input')
      return
    }
    inputRef.current?.focus()
  }

  function tapHotspot(h: Hotspot) {
    setLookMode(false)
    if (phone) {
      if (using) insertTap(itemUseText(using.name, { label: h.label }), { kind: 'use', itemId: using.id, hotspotId: h.id, tap: true })
      else insertTap(hotspotActionText(h), { kind: 'hotspot', hotspotId: h.id })
      return
    }
    if (using) {
      void submitTurn(itemUseText(using.name, { label: h.label }), { kind: 'use', itemId: using.id, hotspotId: h.id, tap: true })
      return
    }
    void submitTurn(hotspotActionText(h), { kind: 'hotspot', hotspotId: h.id })
  }

  function toggleLook() {
    setLookMode((v) => !v)
    if (!lookHintSeen) {
      setLookHintSeen(true)
      writeFlag(LOOK_HINT_KEY)
    }
  }

  async function submitCraft(a: Item, b: Item) {
    setPending({ kind: 'action', label: `Combining ${a.name} and ${b.name}` })
    setFailure(null)
    setNotice(null)
    let wrote: number | null = null
    try {
      const res = await craftItems({ adventureId, itemIdA: a.id, itemIdB: b.id, orientation })
      if (res.status === 'crafted') {
        // Deselect so the sheet shows the log's craft entry; the new item is one tap away.
        setSelection(IDLE)
        setSavedAt(clock())
        wrote = res.n
      } else {
        setNotice(res.narration)
      }
    } catch (err) {
      fail(err, () => void submitCraft(a, b))
    } finally {
      settle(wrote)
    }
  }

  async function submitAction(action: ClientPlayerAction) {
    setPending({ kind: 'action', label: ACTION_LABELS[action.kind] ?? action.kind.replace(/_/g, ' ') })
    setFailure(null)
    setNotice(null)
    let wrote: number | null = null
    try {
      const res = await playerAction({ adventureId, action, orientation })
      if (res.status === 'rejected') setNotice(res.narration)
      else {
        setSavedAt(clock())
        wrote = res.n
      }
    } catch (err) {
      fail(err, () => void submitAction(action))
    } finally {
      settle(wrote)
    }
  }

  /**
   * M22: take off a worn item on the You page. Code only on the server (playerAction), a step like
   * the others; a refusal is shown in the sheet (it covers the story sheet).
   */
  async function submitWear(action: ClientPlayerAction) {
    setPending({ kind: 'action', label: ACTION_LABELS[action.kind] ?? 'Changing clothes' })
    setFailure(null)
    setNotice(null)
    setWearNote(null)
    let wrote: number | null = null
    try {
      const res = await playerAction({ adventureId, action, orientation })
      if (res.status === 'rejected') setWearNote(res.narration)
      else {
        setSavedAt(clock())
        wrote = res.n
      }
    } catch (err) {
      setWearNote(toCallError(err).message)
    } finally {
      settle(wrote)
    }
  }

  /**
   * M21: buy or sell in the trade panel. Code only on the server (no model call, no daily turn); a
   * step like the others: done once its log entry is on screen (M20), so the panel's numbers are
   * the saved ones before the next tap.
   */
  async function submitTrade(action: TradeAction) {
    setPending({ kind: 'action', label: action.kind === 'buy' ? 'Buying' : 'Selling' })
    setFailure(null)
    setNotice(null)
    setTradeNote(null)
    let wrote: number | null = null
    try {
      const res = await tradeItem({ adventureId, action, orientation })
      if (res.status === 'rejected') setTradeNote(res.narration)
      else {
        setSavedAt(clock())
        wrote = res.n
      }
    } catch (err) {
      // Shown in the panel (it covers the story sheet); nothing changed, the player taps again.
      setTradeNote(toCallError(err).message)
    } finally {
      settle(wrote)
    }
  }

  if (live.status === 'loading' || (live.status === 'ready' && liveAdventure && !gate.revealed)) {
    // One loading screen until the first scene is complete (M10): the room, its characters, the
    // starting items' icons and, for a brand-new adventure, the opening voice and theme. A new
    // adventure's screen carries its opening to read meanwhile (M14).
    const opening = freshStart ? (live.turns.find((t) => t.n === 0)?.narration.trim() ?? '') : ''
    return (
      <LoadingScreen
        preset={liveAdventure?.preset ?? null}
        title={liveAdventure?.title ?? null}
        intro={opening || null}
        stage={freshStart ? (gate.firstReady ? 'The first scene is ready.' : 'Painting the first scene…') : 'Opening your adventure…'}
        // A new adventure continues the bar of the "writing your story" screen (NewGameScreen).
        progress={freshStart ? NEW_GAME_WRITTEN + (1 - NEW_GAME_WRITTEN) * loadingProgress : loadingProgress}
        onStart={awaitStart && gate.firstReady ? start : undefined}
      />
    )
  }
  if (live.status !== 'ready' || !adventure) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-slate-300">{live.status === 'missing' ? 'This adventure no longer exists.' : `Could not open this adventure: ${live.error}`}</p>
        <a href="#/" className={btn.primary}>
          Back to your adventures
        </a>
      </main>
    )
  }

  const ended = adventure.status === 'ended'
  // A lock older than its TTL was left by a server that stopped mid-turn (M8 stuck-state recovery):
  // say so and offer the input again. M20: a fresh lock shows nothing and blocks nothing (it is
  // usually this window's own step, still in the snapshot on screen); if another window really is
  // playing, the server refuses and a warning toast says so (see `fail`).
  const abandoned = !pending && !failure && !adventure.lastError && !!adventure.lock && now - adventure.lock.startedAtMs >= TURN_LOCK_TTL_MS ? adventure.lock : null
  const busy = !!pending || gate.waiting
  const serverError = !failure && !pending && adventure.lastError ? adventure.lastError : null
  const player = adventure.player
  // M22: the numbers with what the player wears (the same function the rules roll with).
  const stats = effectiveStats(player)
  const weapon = attackWeapon(hotbar, selection, player.stats.damage)
  const healing = healingItems(hotbar)
  const selectedHealing = using && using.attributes.heal > 0 ? using : null
  const entryDismissed = !!newest && dismissedEntry === newest.n
  const showDeath = !ended && !!death?.restored && !entryDismissed
  const loot = ending ? (room?.groundItems ?? []).filter((it) => ending.lootIds.includes(it.id)) : []
  const showFightOver = !combat && !ended && !!ending && ending.outcome !== 'player_defeated' && !entryDismissed
  const lootIds = new Set(showFightOver ? loot.map((it) => it.id) : [])
  const dismissEntry = () => {
    if (!newest) return
    setDismissedEntry(newest.n)
    writeDismissed(adventureId, newest.n)
  }
  const journal = hasObjectives(adventure) ? journalView(adventure, charNames) : null
  // M12: Look, Journal and the player view sit together in the story sheet (the tools row, or the
  // fight panel's header), within thumb reach. M16: a phone has no Look button (tap the picture).
  const showLook = !ended && hotspots.length > 0 && !outlineHotspots && !phone
  const tools = (
    <>
      {showLook && <LookButton active={lookMode} onToggle={() => setLookMode((v) => !v)} compact={!!combat} />}
      {journal && <JournalButton onOpen={() => setJournalOpen(true)} compact={!!combat} />}
      <PlayerButton onOpen={() => setPlayerOpen(true)} name={adventure.player.name} compact={!!combat} />
    </>
  )
  const livesLeft = Math.max(0, MAX_DEATHS - player.deaths)
  const tapCharacter = (c: Character) => {
    if (combat && enemyIds.has(c.id)) {
      setTargetId(c.id)
      setSelectedId(null)
      return
    }
    // Phone: a highlighted character opens their card, and the highlights make way for it.
    if (phone) setLookMode(false)
    setSelectedId((cur) => (cur === c.id ? null : c.id))
  }
  // M16 (phone): sprites take taps in a fight (targets) or while highlighted; otherwise a tap on
  // them is a tap on the picture (Look).
  const spritesTappable = !ended && (!phone || !!combat || lookMode)
  const lookable = phone && !ended && !gate.waiting
  const highlights = lookMode || outlineHotspots
  const nothingToTap = hotspots.length === 0 && characters.length === 0
  function onScenePointerDown() {
    cardOpenAtDown.current = !!selectedId
  }
  function onSceneClick(e: MouseEvent) {
    if (!lookable || storyOpen) return
    const t = e.target
    if (!(t instanceof Element) || t.closest(SCENE_CONTROLS)) return
    if (cardOpenAtDown.current) return
    toggleLook()
  }
  const unread = phone && !storyOpen && seenN !== null && (newestN > seenN || showIntro)

  // The header's parts: a bar over the scene (tablet, desktop), or the phone transcript's top bar.
  const savesLink = (
    <a href="#/" className={btn.ghost} aria-label="Back to your adventures">
      ←<span className="hidden sm:inline">Saves</span>
    </a>
  )
  const titleBlock = (
    <div className="min-w-0 flex-1">
      <h1 className="truncate font-semibold leading-tight">{adventure.title}</h1>
      <p className="flex min-w-0 items-center gap-x-2 text-xs text-slate-300 wide:text-slate-400">
        <ProgressCue adventure={adventure} />
        <span className="hidden shrink-0 sm:inline">Turn {adventure.turn}</span>
        <span className="hidden min-w-0 sm:inline-flex">
          <SavedIndicator flashAt={savedAt} updatedAtMs={adventure.updatedAtMs} />
        </span>
      </p>
    </div>
  )
  const combatBadge = combat && (
    // Phones show the round in the combat controls; the header keeps room for the title.
    <span className="hidden shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white shadow sm:inline" data-testid="combat-badge">
      Fight · R{combat.round}
    </span>
  )
  const playerStatus = (
    // M12: gold and lives sit left of the health bar; one status cluster, shown once.
    <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-slate-900/80 px-1.5 py-1 text-xs ring-1 ring-white/10 sm:gap-2 sm:px-2" data-testid="player-status">
      <span className="flex items-center gap-1" data-testid="player-gold" aria-label={`Gold ${player.gold}`} role="img">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 text-amber-300" fill="none" stroke="currentColor" strokeWidth="2.2">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5v9M9.5 9.5h4a1.5 1.5 0 010 3h-3a1.5 1.5 0 000 3h4" strokeWidth="1.6" />
        </svg>
        <span className="tabular-nums text-amber-100">{player.gold}</span>
      </span>
      <span className="flex items-center gap-[3px]" data-testid="player-lives" aria-label={`Lives ${livesLeft} of ${MAX_DEATHS}`} role="img">
        {Array.from({ length: MAX_DEATHS }, (_, i) => (
          <span key={i} aria-hidden="true" className={`block h-2 w-2 rounded-full ${i < livesLeft ? 'bg-sky-300' : 'border border-slate-500'}`} />
        ))}
      </span>
      <span className="flex items-center gap-1.5" data-testid="player-hp" aria-label={`Your health ${stats.hp} of ${stats.maxHp}`} role="img">
        <svg aria-hidden="true" viewBox="0 0 24 24" className={`h-3.5 w-3.5 ${stats.hp * 4 <= stats.maxHp ? 'text-red-400' : 'text-rose-400'}`} fill="currentColor">
          <path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.5 1.2 5.4 3.2 1.9-2 3.3-3.2 5.4-3.2 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z" />
        </svg>
        <HpBar hp={stats.hp} maxHp={stats.maxHp} className="hidden w-14 sm:block" />
        <span className="tabular-nums text-slate-100">
          {stats.hp}/{stats.maxHp}
        </span>
      </span>
    </div>
  )
  // M20 (phone): back to the scene from the bottom of the transcript (beside the input).
  const sceneReturn = <SceneReturnButton cue={cue} onClose={transcript.hide} />
  const soundMenu = <SoundMenu note={voice.limitNote} playing={!!voice.playingKey} onStop={voice.stop} settingsHref={hrefFor({ name: 'settings', from: adventureId })} />
  const toastLayer = <ObjectiveToasts toasts={toasts} />

  return (
    // Tablet (portrait): the scene fills the whole screen behind a translucent header and a bottom
    // story sheet. Wide screens (desktop, tablet in landscape): scene left, story right. Phone
    // (M16, either way up): the scene alone with a Story button; the story is a full-screen
    // transcript that slides up over it (the `wide:` styles are off in this layout, index.css).
    <div
      data-theme-playing={theme.playing ?? ''}
      data-scene={gate.waiting ? 'loading' : 'shown'}
      data-layout={phone ? 'phone' : 'standard'}
      className="relative h-dvh overflow-hidden bg-slate-950 wide:grid wide:grid-cols-[minmax(0,1fr)_minmax(20rem,30rem)] wide:grid-rows-[auto_minmax(0,1fr)]">
      {phone ? (
        // Nothing to show at the top of a phone's scene; this only measures the notch (bubbles keep clear of it).
        <div ref={phoneTopRef} aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[env(safe-area-inset-top)]" />
      ) : (
        <header ref={headerRef} className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 bg-gradient-to-b from-slate-950/95 via-slate-950/70 to-transparent px-2 pb-5 pt-[max(0.375rem,env(safe-area-inset-top))] wide:static wide:col-span-2 wide:border-b wide:border-slate-800 wide:bg-none wide:bg-slate-950 wide:px-4 wide:pb-1.5">
          {savesLink}
          {titleBlock}
          {combatBadge}
          {playerStatus}
          {soundMenu}
          <button type="button" className={btn.ghost} aria-pressed={logOpen} aria-label={logOpen ? 'Hide log' : 'Show log'} onClick={() => setLogOpen((v) => !v)}>
            {/* Phones: an icon (the header is full); wider screens keep the words. */}
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 sm:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M5 6h14M5 12h14M5 18h9" />
            </svg>
            <span className="hidden sm:inline">{logOpen ? 'Hide log' : 'Show log'}</span>
          </button>
        </header>
      )}

      <div
        ref={sceneRef}
        onPointerDownCapture={phone ? onScenePointerDown : undefined}
        onClick={phone ? onSceneClick : undefined}
        data-looking={phone ? lookMode : undefined}
        className={
          phone
            ? 'absolute inset-0 z-0 [--scene-top-inset:max(0.75rem,env(safe-area-inset-top))]'
            : 'absolute inset-0 z-0 [--scene-top-inset:calc(max(0.375rem,env(safe-area-inset-top))+3.75rem)] wide:relative wide:inset-auto wide:min-h-0 wide:[--scene-top-inset:0.75rem]'
        }
      >
        <Scene
          room={room}
          characters={characters}
          orientation={orientation}
          preset={adventure.preset}
          selectedCharacterId={combat ? (target?.id ?? null) : selectedId}
          onCharacterSelect={spritesTappable ? tapCharacter : undefined}
          fallen={fallen}
          hpShownElsewhere={combat ? enemyIds : undefined}
          targeting={!!combat}
          spriteActionLabel={combat ? (c) => (enemyIds.has(c.id) ? `Target ${c.name}` : `${c.name}: talk or examine`) : undefined}
          spriteEffects={spriteEffects}
          highlightCharacters={phone && lookMode && !combat}
          insets={insets}
          below={
            // Phone: hotspots exist only while highlighted (a tap elsewhere on the picture is Look).
            !ended && room && (!phone || highlights) ? (
              <HotspotLayer
                hotspots={hotspots}
                revealed={highlights}
                disabled={phone ? gate.waiting : busy}
                onActivate={tapHotspot}
                topInset={insets.top + ROOM_NAME_CHIP_PX}
                usingItem={using?.name ?? null}
              />
            ) : null
          }
        >
          {(combat || marks.length > 0) && (
            <CombatOverlay
              enemies={enemies}
              slotOf={slotOf}
              fallen={fallen}
              targetId={target?.id ?? null}
              insets={insets}
              feedback={fresh && marks.length ? { key: String(fresh.n), marks } : null}
              onTarget={busy ? undefined : setTargetId}
            />
          )}
          {!ended && (
            <SpeechBubbles
              headLift={combat ? HP_PLATE_LIFT : 0}
              lines={bubbles}
              slotOf={slotOf}
              insets={insets}
              onReply={talkTo}
              voice={voice.enabled ? { playingKey: voice.playingKey, onPlay: voice.play, onStop: voice.stop } : undefined}
              onDismiss={(key) => setDismissed((d) => new Set(d).add(key))}
            />
          )}
          {selected && slotOf[selected.id] && (
            <CharacterCard
              character={selected}
              slotId={slotOf[selected.id]!}
              insets={insets}
              busy={phone ? gate.waiting : busy}
              onClose={closeCard}
              onTalk={() => talkTo(selected.id)}
              onExamine={() => {
                setSelectedId(null)
                if (phone) insertTap(examineCharacterText(selected.name), { kind: 'examine', characterId: selected.id })
                else void submitTurn(examineCharacterText(selected.name), { kind: 'examine', characterId: selected.id })
              }}
              usingItem={using?.name ?? null}
              onTrade={combat || ended ? undefined : () => openTrade(selected.id)}
              onUseItem={() => {
                if (!using) return
                setSelectedId(null)
                const words = itemUseText(using.name, { label: selected.name, character: true })
                const via: TurnVia = { kind: 'use', itemId: using.id, characterId: selected.id, tap: true }
                if (phone) insertTap(words, via)
                else void submitTurn(words, via)
              }}
            />
          )}
        </Scene>
        {gate.waiting && <SceneVeil visible={gate.veil} />}
        {!phone && toastLayer}
      </div>

      {phone && (
        <PhoneSceneBar
          barRef={storyBarRef}
          open={storyOpen}
          onOpen={() => openStory('dialog')}
          unread={unread}
          pending={!!pending}
          looking={lookMode}
          nothingToTap={nothingToTap}
          showHint={!lookHintSeen}
          canLook={lookable}
          onToggleLook={toggleLook}
        />
      )}

      <section
        ref={sheetRef}
        style={
          {
            '--sheet-alpha': `${Math.round(settings.display.panelOpacity * 100)}%`,
            // Phone with the on-screen keyboard up (iOS): the transcript fits the visible part.
            ...(phone && keyboard ? { top: keyboard.top, height: keyboard.height } : {}),
          } as CSSProperties
        }
        className={
          phone
            ? // M16: full screen, slides up from the bottom (transform only, ~180 ms; instant with
              // reduced motion via index.css). Hidden and inert when closed, but kept mounted: the
              // log's scroll position and everything typed survive closing and opening.
              `fixed inset-x-0 top-0 z-30 flex h-dvh flex-col bg-slate-950 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] outline-none will-change-transform landscape:grid landscape:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)] ${cue ? 'landscape:grid-rows-[auto_auto_minmax(0,1fr)]' : 'landscape:grid-rows-[auto_minmax(0,1fr)]'} ${
                  storyOpen ? 'visible translate-y-0 [transition:translate_180ms_cubic-bezier(0.2,0.8,0.2,1),visibility_0s]' : 'invisible translate-y-full [transition:translate_160ms_ease-in,visibility_0s_linear_160ms]'
                }`
            : `absolute inset-x-0 bottom-0 z-10 flex flex-col rounded-t-2xl border-t border-slate-700/60 bg-slate-950/(--sheet-alpha) shadow-[0_-8px_24px_rgba(0,0,0,0.35)] backdrop-blur-md ${logOpen ? 'h-[56dvh]' : 'max-h-[56dvh]'} wide:static wide:h-auto wide:max-h-none wide:min-h-0 wide:rounded-none wide:border-l wide:border-t-0 wide:border-slate-800 wide:bg-slate-950 wide:shadow-none wide:backdrop-blur-none`
        }
        aria-label="Story"
        {...(phone ? { role: 'dialog', 'aria-modal': true, tabIndex: -1, inert: !storyOpen, 'data-testid': 'transcript', 'data-open': storyOpen } : {})}
      >
        {phone && (
          <TranscriptTopBar onClose={transcript.hide}>
            {savesLink}
            {titleBlock}
            {combatBadge}
            {playerStatus}
            {soundMenu}
          </TranscriptTopBar>
        )}
        {phone && cue && <SceneCueStrip cue={cue} onLook={transcript.hide} />}
        {phone && (
          <p className="sr-only" role="status">
            {cue ? `${SCENE_CUE_TEXT[cue]}.` : ''}
          </p>
        )}
        <div
          data-log-scroll
          className={
            phone
              ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3'
              : `min-h-16 overflow-y-auto overscroll-contain px-4 py-3 ${logOpen ? 'flex-1' : 'max-h-[20dvh] wide:flex-1 wide:max-h-none'}`
          }
        >
          <StoryLog
            turns={turns}
            pending={pending?.kind === 'turn' ? pending.label : gate.heldInput}
            expanded={phone || logOpen}
            names={charNames}
            earlier={live.hasEarlier ? { status: live.earlierStatus, load: live.loadEarlier } : null}
          />
        </div>

        {/* The controls may shrink (the log keeps a few lines): status and the item panel scroll on
            short screens (phone in landscape, keyboard open, item selected) so hotbar and input stay visible. */}
        <div
          className={`flex min-h-0 flex-col gap-2 border-t border-slate-800 px-3 pt-2 wide:bg-slate-950 ${
            phone && keyboard ? 'pb-2' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]'
          } ${phone ? 'landscape:justify-end landscape:overflow-y-auto landscape:overscroll-contain landscape:border-l landscape:border-t-0' : ''}`}
        >
          <div
            className={`flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain ${phone ? 'max-h-[45dvh] landscape:max-h-none landscape:flex-1' : 'max-h-[30dvh] wide:max-h-[45dvh]'}`}
          >
            {failure && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200" data-testid="call-error">
                <span className="flex-1">{failure.error.message}</span>
                {failure.error.reason === 'gemini_key' && <KeyProblemLink from={adventureId} />}
                {failure.retry && (
                  <button type="button" className={btn.secondary} onClick={failure.retry}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {serverError && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                <span className="flex-1">
                  “{serverError.input}” didn't go through: {serverError.message}
                </span>
                <button type="button" className={btn.secondary} onClick={() => void submitTurn(serverError.input)}>
                  Retry
                </button>
              </div>
            )}
            {abandoned && !ended && (
              <div role="status" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                <span className="flex-1">
                  {abandoned.kind === 'turn' ? `“${abandoned.input}” didn't finish: the server stopped while working on it. Nothing was saved.` : "Your last action didn't finish. Nothing was saved."}
                </span>
                {abandoned.kind === 'turn' && abandoned.input && (
                  <button type="button" className={btn.secondary} onClick={() => void submitTurn(abandoned.input)}>
                    Try again
                  </button>
                )}
              </div>
            )}
            {notice && (
              <p role="status" className="rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-200">
                {notice}
              </p>
            )}
            {pending?.kind === 'action' && (
              <p className="flex items-center gap-2 text-sm text-slate-400" data-testid="action-pending">
                <Spinner /> {pending.label}…
              </p>
            )}

            {ended ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3" data-testid="ended-card">
                <p className="font-semibold text-amber-200">
                  The adventure has ended{adventure.ending ? ` — ${OUTCOME_TITLES[adventure.ending.outcome].toLowerCase()}` : ''}.
                </p>
                <p className="mt-1 text-sm text-slate-300">This story is finished and can no longer be played. You can still read it, open its storybook or delete it.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {phone && sceneReturn}
                  <button type="button" className={btn.primary} onClick={() => setEndView('ending')}>
                    See the ending
                  </button>
                  <a href={hrefFor({ name: 'storybook', adventureId, from: 'ending' })} className={btn.secondary}>
                    Storybook
                  </a>
                  <a href="#/" className={btn.secondary}>
                    Back to your adventures
                  </a>
                </div>
              </div>
            ) : (
              <>
                {combat ? (
                  <CombatControls
                    combat={combat}
                    enemies={enemies}
                    order={turnOrder(combat, characters, 'You')}
                    target={target}
                    onTarget={setTargetId}
                    weapon={weapon}
                    healing={healing}
                    selectedHealing={selectedHealing}
                    onClearWeapon={() => setSelection(IDLE)}
                    tools={tools}
                    busy={busy}
                    onAction={(a) => {
                      // A healing item is used up by Use item: drop the selection so Attack falls back to the best weapon.
                      if (a.kind === 'combat_use_item') setSelection(IDLE)
                      void submitAction(a)
                    }}
                  />
                ) : (
                  <>
                    {showFightOver && ending && (
                      <FightOverCard
                        outcome={ending.outcome}
                        loot={loot}
                        hotbarFull={hotbar.every((it) => it !== null)}
                        busy={busy}
                        onAction={(a) => void submitAction(a)}
                        onClose={dismissEntry}
                      />
                    )}
                    {showIntro && journal?.main && (
                      <QuestIntro
                        quest={journal.main}
                        onOpen={() => {
                          setIntroSeen(true)
                          setJournalOpen(true)
                        }}
                        onClose={() => setIntroSeen(true)}
                      />
                    )}
                    <PlayerPanel adventure={adventure} room={room} disabled={busy} onSuggest={changeText} tools={tools} characters={characters} onTrade={openTrade} />
                    <GroundItems
                      items={(room?.groundItems ?? []).filter((it) => !lootIds.has(it.id))}
                      hotbarFull={hotbar.every((it) => it !== null)}
                      disabled={busy}
                      onAction={(a) => void submitAction(a)}
                    />
                  </>
                )}
              </>
            )}
          </div>
          {!ended && (
            <>
              {/* In a fight the combat controls show what a selected item does (Attack swings it, Use item
                  drinks it), so the detail panel would only push the log and the round off a phone screen.
                  Moving items waits until the fight is over. */}
              <div className="min-h-0 overflow-y-auto overscroll-contain empty:hidden">
                {!(combat && selection.mode === 'use') && (
                  <ItemPanel
                    hotbar={hotbar}
                    selection={selection}
                    onSelectionChange={setSelection}
                    onAction={(a) => void submitAction(a)}
                    onCombine={(a, b) => void submitCraft(a, b)}
                    inCombat={!!adventure.combat}
                    disabled={busy}
                    needed={needed}
                    equipment={player.equipment}
                  />
                )}
              </div>
              <Hotbar hotbar={hotbar} selection={selection} onSelectionChange={setSelection} onAction={(a) => void submitAction(a)} disabled={busy} />
              <TurnInput
                value={text}
                onChange={changeText}
                onSubmit={submitTyped}
                disabled={false}
                pending={!!pending || gate.waiting}
                addressee={addressee}
                onClearAddressee={() => setAddresseeId(null)}
                item={using}
                onClearItem={() => setSelection(IDLE)}
                itemChip={false}
                inputRef={inputRef}
                leading={phone ? sceneReturn : undefined}
              />
            </>
          )}
        </div>
      </section>

      {/* Phone: toasts show over the scene and over the open transcript alike (M16). */}
      {phone && (
        <div
          className={`pointer-events-none absolute inset-0 z-[35] ${storyOpen ? '[--scene-top-inset:calc(env(safe-area-inset-top)+4.5rem)]' : '[--scene-top-inset:max(0.75rem,env(safe-area-inset-top))]'}`}
        >
          {toastLayer}
        </div>
      )}
      {showDeath && death && <DeathScreen notice={death} roomName={room?.name ?? null} onContinue={dismissEntry} />}
      {journalOpen && journal && !ended && <JournalSheet view={journal} onClose={closeJournal} />}
      {playerOpen && !ended && <PlayerSheet adventure={adventure} onClose={closePlayer} onAction={(a) => void submitWear(a)} busy={busy} note={wearNote} />}
      {trader && !ended && (
        <TradePanel adventure={adventure} trader={trader} busy={!!pending || gate.waiting} note={tradeNote} onTrade={(a) => void submitTrade(a)} onClose={closeTrade} />
      )}
      {ended && (
        // M14: a veil (not nothing) while the end screen's code loads: the final scene is never left
        // looking playable for a moment before the ending opens.
        <Suspense fallback={endView === 'ending' ? <EndingLoading /> : null}>
          <EndingFlow
            adventureId={adventureId}
            adventure={adventure}
            turns={turns}
            view={endView}
            onView={(view) => {
              setEndView(view)
              // "Read the story" on a phone: the transcript is where the story is (M16).
              if (view === null && phone) transcript.show()
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

/** The end screen's chunk is loading (same look as EndingFlow's own veil, which lives in that chunk). */
function EndingLoading() {
  return (
    <div data-testid="ending-veil" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px]">
      <p role="status" className="flex items-center gap-2 rounded-full bg-slate-950/80 px-4 py-2 text-sm text-slate-200 shadow">
        <Spinner className="h-4 w-4" /> The story draws to a close…
      </p>
    </div>
  )
}

/**
 * The single, unobtrusive veil over the old scene while the next one loads (M10). It catches taps
 * at once; it only becomes visible after VEIL_DELAY_MS so a quick swap never flashes, and fades
 * (instantly with reduced motion, by the global transition rule).
 */
function SceneVeil({ visible }: { visible: boolean }) {
  return (
    <div
      data-testid="scene-veil"
      data-visible={visible}
      className={`absolute inset-0 z-[5] flex items-start justify-center bg-slate-950/35 pt-[calc(var(--scene-top-inset,0.75rem)+2.5rem)] transition-opacity duration-300 ${visible ? 'opacity-100' : 'opacity-0'}`}
    >
      <p role="status" className="flex items-center gap-2 rounded-full bg-slate-950/75 px-3 py-1.5 text-xs text-slate-200 shadow backdrop-blur-sm">
        <Spinner className="h-3 w-3" /> The scene takes shape…
      </p>
    </div>
  )
}

const dismissedKey = (adventureId: string) => `fyoa.dismissed.${adventureId}`
const introKey = (adventureId: string) => `fyoa.questIntro.${adventureId}`

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeFlag(key: string): void {
  try {
    localStorage.setItem(key, '1')
  } catch {
    // storage unavailable (private mode): the main quest may be shown again after a reload
  }
}

function readDismissed(adventureId: string): number | null {
  try {
    const v = Number(localStorage.getItem(dismissedKey(adventureId)))
    return Number.isInteger(v) && v > 0 ? v : null
  } catch {
    return null
  }
}

function writeDismissed(adventureId: string, n: number): void {
  try {
    localStorage.setItem(dismissedKey(adventureId), String(n))
  } catch {
    // storage unavailable (private mode): the dialog may show again after a reload
  }
}
