import { samePoint, walkMessage, type Language, type LoginResponse, type Point, type StringId, type WorldMap } from '@nebotok/core';
import { AUTO, Game, Scale } from 'phaser';
import { addPin, listProfiles, logout } from './api.ts';
import { createArena } from './arena/arena-link.ts';
import { automatedBrowser } from './automated.ts';
import { createBattles } from './battles.ts';
import { createBubbles } from './bubbles.ts';
import { createClipPlayer } from './clip-player.ts';
import { createDuels } from './duels.ts';
import { createTrades } from './trades.ts';
import { connect, type ConnectionStatus, type WorldConnection, type WorldRoom } from './connection.ts';
import { initialControls, otherControls, saveControls, type Controls } from './controls-choice.ts';
import { element } from './dom.ts';
import { createGlides } from './glides.ts';
import { createHud } from './hud.ts';
import { createInput } from './input.ts';
import { ISLANDS, START_MAP } from './islands.ts';
import { createJobs } from './jobs-link.ts';
import { initialLanguage, otherLanguage, saveLanguage } from './language.ts';
import { loadMap } from './map-loader.ts';
import { createNameTags } from './names.ts';
import { createOutbox } from './outbox.ts';
import { createPlayerSettings } from './player-settings.ts';
import { createPinSetup } from './pin-setup.ts';
import { createProfileScreen } from './profile-screen.ts';
import { createRequestPacer } from './request-pacer.ts';
import { forgetSession, saveSession, storedSession, type StoredSession } from './session.ts';
import type { Command } from './self-walker.ts';
import { createSettings } from './settings.ts';
import { createSound, tapSounds } from './sound.ts';
import { createCries } from './sounds-creatures.ts';
import { createPanelSounds } from './sounds-ui.ts';
import { createSpeech } from './speech.ts';
import { createSkills } from './skills-link.ts';
import { createStoryCues } from './storm-cue.ts';
import { createStormEvents } from './storm-event.ts';
import { createGreatStorm } from './great-storm.ts';
import { STORY } from './story-content.ts';
import { createStory } from './story-link.ts';
import { createTalkHint } from './talk-hint.ts';
import { createTalks } from './talks.ts';
import { createUpdates } from './updates.ts';
import { useControls } from './use-controls.ts';
import { createWalkHint } from './walk-hint.ts';
import { installTestHook, type Screen, type TestPlayer } from './test-hook.ts';
import { feedWorldView } from './world-feed.ts';
import { WorldScene } from './world-scene.ts';
import { createWorldView } from './world-view.ts';
import { integerView } from './zoom.ts';

let language: Language = initialLanguage();
let controls: Controls = initialControls();
let room: WorldRoom | null = null;
let session = storedSession();
let inWorld = false;
let world: WorldConnection | null = null;
let connection: ConnectionStatus | null = null;
let settled = false;
let protocol: number | null = null;
let playerCount: number | null = null;
let roomMap: string | null = null;
let mapFailed = false;
/** Whether the signed-in profile is known to have no PIN yet, so the settings offer to add one. */
let canAddPin = false;
let stopFeed: () => void = () => {};
let stopBattles: () => void = () => {};
let stopArena: () => void = () => {};
let stopDuels: () => void = () => {};
let stopTrades: () => void = () => {};
let stopStory: () => void = () => {};
let stopTalks: () => void = () => {};
let stopCues: () => void = () => {};
let stopSkills: () => void = () => {};
let stopJobs: () => void = () => {};
let stopPlayerSettings: () => void = () => {};
let stopBubbles: () => void = () => {};
let stopGlides: () => void = () => {};
let stopStormEvents: () => void = () => {};
let stopGreatStorm: () => void = () => {};
/** Every island's map once loaded, so the compass can point the way to a goal on another island. */
let islandMaps: readonly WorldMap[] = [];

/** Talk, battle, skill and board requests share the server's limit, so they share one pacer. */
const requests = createRequestPacer({
  now: () => performance.now(),
  later: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});
const view = createWorldView();
const names = createNameTags(element<HTMLElement>('#names'), { place: (labels, boxes) => bubbles.tags.place(labels, boxes) });
const scene = new WorldScene({
  view,
  frame: (now) => frame(now),
  labels: (labels) => names.place(inWorld ? labels : []),
  npcLook: (npc, at) => {
    const look = talks.look(npc, at, view.predicted()?.tile ?? null);
    return look.mark !== null && greatStorm.hidesMark(npc, look.mark) ? { ...look, mark: null } : look;
  },
  spotRest: (spot, now) => {
    const left = skills.restLeft(spot, now);
    const of = restMs(spot);
    return left > 0 && of > 0 ? Math.min(1, left / of) : 0;
  },
  wakeShrine: () => {
    const progress = battles.progress();
    return progress ? progress.lastShrine : undefined;
  },
});
const sound = createSound();
tapSounds(sound);
const cries = createCries(sound);
const panelSounds = createPanelSounds((id) => sound.play(id));
const hud = createHud(language, sound);
/** A battle, an arena fight or a screen about creatures is up over the world. */
const creaturesUp = (): boolean => arena.overlay() !== null || battles.overlay() !== null;
const arena = createArena({
  game: () => game,
  language: () => language,
  connection: () => world,
  progress: () => battles.progress(),
  changed: () => {
    input.release();
    showScreen();
  },
  started: () => startClean(),
  learned: (moves) => battles.learned(moves),
  watcher: () => view.shown(performance.now()).some((player) => player.self && player.watching),
  standing: () => view.standing()?.map.id ?? null,
  readAloud: (words, then) => speech.onHint(words, then),
  canSay: (words) => speech.has(null, words),
  say: (words) => speech.say(null, words),
  turtle: () => playerSettings.turtle(),
  turnTurtleOn: () => playerSettings.toggleTurtle(),
  sound,
  cries,
});
const battles = createBattles({
  game: () => game,
  language: () => language,
  toast: (id, kind) => hud.toast(id, kind),
  changed: () => {
    input.release();
    showScreen();
  },
  battleStarted: () => startClean(),
  standing: () => view.standing(),
  starterOffered: () => talks.offersStarter(),
  requests,
  readToMe: () => playerSettings.readToMe() === true,
  say: (words) => speech.say(null, words),
  canSay: (words) => speech.has(null, words),
  readAloud: (words) => speech.onHint(words),
  bottomTaken: () => hud.state().welcome !== null || hud.state().toast !== null,
  arenaUp: () => arena.overlay() !== null,
  talking: () => talks.isOpen(),
  sound,
  cries,
});
const playerSettings = createPlayerSettings({
  requests,
  changed: () => {
    settings.setReadToMe(playerSettings.readToMe());
    settings.setTurtle(playerSettings.turtle());
    settings.setSounds(playerSettings.sounds());
    // Until a player's settings arrive, sounds are on, as they are for a new player.
    sound.setOn(playerSettings.sounds() ?? true);
  },
});
const clips = createClipPlayer({ playing: (playing) => sound.setDucked(playing), muted: automatedBrowser() });
const speech = createSpeech({ language: () => language, readToMe: () => playerSettings.readToMe() === true, player: clips });
const duels = createDuels(element<HTMLElement>('#duel'), {
  language: () => language,
  couriers: () => view.shown(performance.now()),
  standing: () => {
    const tile = view.predicted()?.tile;
    const map = view.standing()?.map.id;
    return tile && map ? { map, ...tile } : null;
  },
  team: () => battles.progress()?.team ?? [],
  requests,
  speech,
  toast: (id) => hud.toast(id, 'news'),
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
    showScreen();
  },
  sound,
  trade: (to) => trades.ask(to),
});
const trades = createTrades(element<HTMLElement>('#trade'), {
  language: () => language,
  couriers: () => view.shown(performance.now()),
  progress: () => battles.progress(),
  storage: () => battles.storage(),
  covered: () => battles.overlay() === 'learn',
  requests,
  speech,
  toast: (id) => hud.toast(id, 'news'),
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
    showScreen();
  },
  sound,
});
const storyCues = createStoryCues({
  scene,
  speech,
  language: () => language,
  free: () => inWorld && !settings.isOpen() && !pinSetup.isOpen() && !creaturesUp() && story.overlay() === null && skills.overlay() === null && jobs.overlay() === null,
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
  },
  sound,
});
const talks = createTalks({
  language: () => language,
  progress: () => battles.progress(),
  jobs: () => jobs.board(),
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
    showScreen();
  },
  speech,
  cue: (cue, key) => storyCues.fromTalk(cue, key),
  requests,
  held: () => creaturesUp(),
  sound,
});
const story = createStory({
  language: () => language,
  blocked: () => !inWorld || pinSetup.isOpen() || creaturesUp() || talks.isOpen() || storyCues.playing() || skills.overlay() !== null || jobs.overlay() !== null,
  standing: () => view.standing(),
  maps: () => islandMaps,
  skills: () => skills.message(),
  resting: () => skills.resting(performance.now()),
  lookAt: (tile) => scene.lookAt(tile),
  changed: () => {
    input.release();
    showScreen();
  },
  speech,
  sound,
  compassOverride: () => greatStorm.compass(),
  questsHeld: () => greatStorm.holdsQuests(),
});
const skills = createSkills({
  language: () => language,
  player: () => session?.profile?.id ?? null,
  progress: () => battles.progress(),
  blocked: () => !inWorld || pinSetup.isOpen() || creaturesUp() || talks.isOpen() || storyCues.playing() || jobs.overlay() !== null,
  news: (lines, tone, picture, soundId) => story.news(lines, tone, picture, soundId),
  openBoard: (station) => jobs.open(station),
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
    showScreen();
  },
  requests,
  sound,
});
const jobs = createJobs({
  language: () => language,
  progress: () => battles.progress(),
  skills: () => skills.message(),
  blocked: () => !inWorld || pinSetup.isOpen() || creaturesUp() || talks.isOpen() || storyCues.playing() || story.overlay() !== null || skills.overlay() !== null,
  news: (lines, picture, soundId) => story.news(lines, 'good', picture, soundId),
  refused: (id) => hud.toast(id),
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
    showScreen();
  },
  requests,
  speech,
});
const bubbles = createBubbles(element<HTMLButtonElement>('.say-button'), element<HTMLElement>('#say-grid'), element<HTMLElement>('#bubbles'), {
  language: () => language,
  couriers: () => view.shown(performance.now()),
  free: () => inWorld && connection === 'connected' && screen() === 'world' && !settings.isOpen() && !talks.isOpen() && !storyCues.playing(),
  speech,
  readToMe: () => playerSettings.readToMe() === true,
  sound,
  toast: (id) => hud.toast(id),
  changed: () => input.release(),
});
const glides = createGlides(element<HTMLElement>('#glide'), element<HTMLElement>('#glide-landing'), {
  language: () => language,
  standing: () => view.standing(),
  flags: () => story.flags(),
  gliding: () => view.gliding(),
  landed: () => worldDrawn(),
  avatar: () => session?.profile?.avatar ?? null,
  requests,
  speech,
  sound,
  changed: () => {
    input.release();
    if (scene.mapId !== null) scene.setMarker(null);
    showScreen();
  },
});
const stormEvents = createStormEvents(element<HTMLElement>('#storm-event'), {
  scene,
  language: () => language,
  standing: () => view.standing(),
  tile: () => view.predicted()?.tile ?? null,
  flags: () => story.flags(),
  requests,
  sound,
  speech,
  toast: (id) => hud.toast(id),
  news: (lines, picture, soundId, said) => story.news(lines, 'good', picture, soundId, said),
  lookAt: (tile) => scene.lookAt(tile),
});
const greatStorm = createGreatStorm(element<HTMLElement>('#great-storm'), {
  scene,
  language: () => language,
  standing: () => view.standing(),
  tile: () => view.predicted()?.tile ?? null,
  sharing: () => ({ self: view.self(), others: view.shown(performance.now()).filter((player) => !player.self) }),
  flags: () => story.flags(),
  requests,
  sound,
  speech,
  toast: (id) => hud.toast(id),
  news: (lines, picture, soundId, said) => story.news(lines, 'good', picture, soundId, said),
  lookAt: (tile) => scene.lookAt(tile),
  walkTo: (tile) => {
    scene.setMarker(tile);
    outbox.send({ kind: 'to', target: tile });
  },
});
/** How long a spot rests after a success, in ms: its skill's `restSeconds`. */
const restMs = (spot: string): number => {
  const skill = STORY.skills?.skills.get(STORY.skills.spots.get(spot)?.skill ?? '');
  return skill?.uses === 'spots' ? skill.restSeconds * 1_000 : 0;
};
const updates = createUpdates({ language, busy: () => creaturesUp() || talks.isOpen() || skills.overlay() !== null || jobs.overlay() !== null });
const hint = createWalkHint(element<HTMLElement>('.walk-hint'));
const talkHint = createTalkHint(element<HTMLElement>('.talk-hint'));
const settings = createSettings(language, controls, {
  onLanguage: () => setLanguage(otherLanguage(language)),
  onControls: () => setControls(otherControls(controls)),
  onReadToMe: () => playerSettings.toggleReadToMe(),
  onTurtle: () => playerSettings.toggleTurtle(),
  onSounds: () => playerSettings.toggleSounds(),
  onAddPin: () => {
    pinSetup.open();
    showScreen();
  },
  onSwitchPlayer: () => void switchPlayer(),
  onOpen: (open) => sound.play(open ? 'ui.open' : 'ui.close'),
});
const pinSetup = createPinSetup(element<HTMLElement>('#pin-setup'), {
  language: () => language,
  submit: async (pin) => {
    if (!session) return 'signedOut';
    const added = await addPin(session.token, pin);
    if (added.ok) setCanAddPin(false);
    return added.ok ? null : added.error;
  },
  ended: (end) => {
    showScreen();
    if (end === 'signedOut') sessionEnded('connection.signedOut');
    else if (end === 'hasPin') {
      setCanAddPin(false);
      hud.toast('profile.error.hasPin');
    }
  },
});
const profiles = createProfileScreen(element<HTMLElement>('#profiles'), {
  language: () => language,
  signedIn: (login: LoginResponse) => {
    sound.play('ui.login');
    saveSession(login);
    session = storedSession();
    enterWorld();
  },
});

/** A command reaches the server only when the prediction accepts it too, so the two agree. */
function deliver(command: Command) {
  if (connection !== 'connected') return;
  const from = room ? view.command(command) : null;
  if (!room || !from) return;
  const message = walkMessage(command, from);
  room.send(message.type, message.payload);
  if (command.kind !== 'stop') hint.walked();
}

const outbox = createOutbox({
  deliver,
  now: () => performance.now(),
  later: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});

const input = createInput({
  surface: element<HTMLElement>('#world'),
  joystick: { base: element<HTMLElement>('.joystick'), knob: element<HTMLElement>('.joystick-knob') },
  outbox,
  controls: () => controls,
  active: () => inWorld && room !== null && connection === 'connected' && !settings.isOpen() && !pinSetup.isOpen() && !creaturesUp() && duels.overlay() === null && trades.overlay() === null && glides.overlay() === null && story.overlay() === null && skills.overlay() === null && jobs.overlay() === null && !talks.isOpen() && !storyCues.playing() && !bubbles.isOpen(),
  screenToTile: (x, y) => scene.screenToTile(x, y),
  canReach: (tile) => view.canReach(tile),
  marker: (tile, refused) => scene.setMarker(tile, refused),
  ...useControls(view, talks, skills, glides),
  // A storm's wisp or lit spot takes the tap before the card of a courier standing there.
  tapped: (tile) => stormEvents.tapped(tile) || greatStorm.tapped(tile) || (!stormEvents.claims(tile) && !greatStorm.claims(tile) && duels.tapped(tile)),
});

/** Where the new player's hint points: at the character who gives the first creature, while nothing else is up. */
function talkHintSpot(): { npc: string; at: Point } | null {
  const npc = talks.starterNpc();
  if (npc === null || !inWorld || connection !== 'connected' || settings.isOpen() || pinSetup.isOpen() || creaturesUp() || story.overlay() !== null || skills.overlay() !== null || jobs.overlay() !== null || talks.isOpen() || storyCues.playing()) return null;
  const at = scene.npcOnScreen(npc);
  return at ? { npc, at } : null;
}

function frame(now: number) {
  view.tick(now);
  battles.frame(now);
  arena.frame(now);
  duels.frame(now);
  trades.frame(now);
  glides.frame();
  stormEvents.frame();
  greatStorm.frame();
  talks.frame(now);
  story.frame();
  skills.frame(now);
  jobs.frame();
  storyCues.frame(now);
  cries.frame(now);
  bubbles.frame(now);
  input.frame();
  if (inWorld && playerCount !== null) hud.setCompany(playerCount > 1 || view.others() > 0);
  const pointing = talkHintSpot();
  talkHint.update(pointing?.at ?? null);
  // A new player is shown whom to tap first; the walking hint waits until then.
  hint.update(inWorld && connection === 'connected' && view.predicted() !== null && !settings.isOpen() && !pinSetup.isOpen() && !creaturesUp() && story.overlay() === null && skills.overlay() === null && jobs.overlay() === null && !talks.isOpen() && !storyCues.playing() && pointing === null, controls);
  const predicted = view.predicted();
  const marked = scene.markerTile;
  if (marked && predicted && predicted.intent === 'idle' && !predicted.moving && samePoint(predicted.tile, marked)) scene.setMarker(null);
}

function setControls(next: Controls) {
  controls = next;
  saveControls(next);
  input.release();
  settings.setControls(next);
}

function setLanguage(next: Language) {
  language = next;
  saveLanguage(next);
  hud.setLanguage(next);
  settings.setLanguage(next);
  profiles.setLanguage(next);
  pinSetup.setLanguage(next);
  updates.setLanguage(next);
}

function screen(): Screen {
  return !inWorld ? profiles.state().view : pinSetup.isOpen() ? 'pinSetup' : (arena.overlay() ?? battles.overlay() ?? duels.overlay() ?? trades.overlay() ?? glides.overlay() ?? story.overlay() ?? skills.overlay() ?? jobs.overlay() ?? 'world');
}

function showScreen() {
  const shown = screen();
  document.body.dataset.screen = shown;
  panelSounds(shown);
}

function setCanAddPin(next: boolean) {
  canAddPin = next;
  settings.setCanAddPin(next);
}

/** The stored session does not say whether the profile has a PIN, so the list is asked. */
async function learnPin(signedIn: StoredSession) {
  const id = signedIn.profile?.id;
  if (id === undefined) return;
  const listed = await listProfiles();
  if (!listed.ok || session?.token !== signedIn.token) return;
  setCanAddPin(listed.value.find((profile) => profile.id === id)?.hasPin === false);
}

function setInWorld(next: boolean) {
  inWorld = next;
  if (!next) {
    pinSetup.close();
    setCanAddPin(false);
  }
  showScreen();
  settings.setSignedIn(next);
}

async function showMap(id: string) {
  try {
    const map = await loadMap(id);
    await scene.booted;
    // A glide may have taken the courier on while this map loaded: only the island it is on is drawn.
    if (roomMap !== null && id !== roomMap) return;
    await scene.showMap(map);
    if (id === roomMap) view.setMap(map.world);
    mapFailed = false;
  } catch {
    // The badge or the profile screen already says when the server cannot be reached; the next
    // join asks for the map again.
    mapFailed = true;
  }
}

/**
 * Whatever the page was doing with your courier is dropped: held keys, anything waiting to be sent,
 * the prediction and the marker. Done when a drop begins and again when it ends, so a tap from
 * before or during a drop never sets the courier walking later.
 */
function startClean() {
  input.release();
  outbox.reset();
  view.restart();
  if (scene.mapId !== null) scene.setMarker(null);
}

function forgetRoom() {
  stopFeed();
  stopFeed = () => {};
  stopBattles();
  stopBattles = () => {};
  stopArena();
  stopArena = () => {};
  stopDuels();
  stopDuels = () => {};
  stopTrades();
  stopTrades = () => {};
  stopStory();
  stopStory = () => {};
  stopTalks();
  stopTalks = () => {};
  stopCues();
  stopCues = () => {};
  stopSkills();
  stopSkills = () => {};
  stopJobs();
  stopJobs = () => {};
  stopPlayerSettings();
  stopPlayerSettings = () => {};
  stopBubbles();
  stopBubbles = () => {};
  stopGlides();
  stopGlides = () => {};
  stopStormEvents();
  stopStormEvents = () => {};
  stopGreatStorm();
  stopGreatStorm = () => {};
  room = null;
  input.release();
  outbox.reset();
  requests.reset();
  view.reset();
  if (scene.mapId !== null) scene.setMarker(null);
  roomMap = null;
}

async function leaveWorld() {
  const leaving = world;
  world = null;
  connection = null;
  forgetRoom();
  battles.reset();
  arena.reset();
  duels.reset();
  duels.setArena(false);
  trades.reset();
  story.reset();
  talks.reset();
  skills.reset();
  jobs.reset();
  storyCues.reset();
  playerSettings.reset();
  speech.stop();
  cries.reset();
  bubbles.reset();
  glides.reset();
  stormEvents.reset();
  greatStorm.reset();
  await leaving?.leave();
}

function showProfiles(notice: StringId | null) {
  setInWorld(false);
  hud.setWelcome(undefined);
  profiles.show(notice);
}

/** A session that no longer works is forgotten, and the profile screen says why. */
function sessionEnded(notice: StringId) {
  void leaveWorld();
  forgetSession();
  session = null;
  showProfiles(notice);
}

function enterWorld() {
  if (!session) {
    showProfiles(null);
    return;
  }
  profiles.hide();
  setInWorld(true);
  void learnPin(session);
  settled = false;
  protocol = null;
  playerCount = null;
  world = connect(session.token, () => language, {
    status: (status) => {
      const was = connection;
      connection = status;
      if (status !== 'connecting') settled = true;
      // A drop stands the courier still on the server, so after a reconnect what the outbox last
      // sent no longer holds: the same walk asked again is a new request, not a repeat to swallow.
      if (status !== was) startClean();
      // A page that had a status this session and is connecting again lost touch with the server.
      hud.setStatus(status, status === 'unreachable' || (status === 'connecting' && was !== null));
      updates.connection(status);
      if (status === 'signedOut') sessionEnded('connection.signedOut');
      else if (status === 'replaced') sessionEnded('profile.takenOver');
    },
    welcome: (welcome) => {
      protocol = welcome.protocol;
      duels.setArena(welcome.arena);
      hud.setWelcome(welcome);
    },
    players: (count) => {
      playerCount = count;
    },
    room: (joined) => {
      forgetRoom();
      // The count comes from the room's state alone. `welcome` carries the count from when the
      // server seated this page, but it arrives after the state, which another player joining in
      // between may already have raised: taking it would set the count back for good.
      playerCount = null;
      room = joined;
      stopBattles = battles.joined(joined);
      stopArena = arena.joined(joined);
      stopDuels = duels.joined(joined);
      stopTrades = trades.joined(joined);
      stopStory = story.joined(joined);
      stopTalks = talks.joined(joined);
      stopCues = storyCues.joined(joined);
      stopSkills = skills.joined(joined);
      stopJobs = jobs.joined(joined);
      stopPlayerSettings = playerSettings.joined(joined);
      stopBubbles = bubbles.joined(joined);
      stopGlides = glides.joined(joined);
      stopStormEvents = stormEvents.joined(joined);
      stopGreatStorm = greatStorm.joined(joined);
      if (islandMaps.length < ISLANDS.length) void loadIslandMaps();
      stopFeed = feedWorldView(joined, view, {
        map: (id) => {
          roomMap = id;
          void showMap(id);
        },
        refused: () => {
          // The walk the server turned down flashes the same cross as a tap on a tile out of reach.
          const tile = scene.markerTile;
          scene.setMarker(null);
          if (tile) scene.setMarker(tile, true);
        },
      });
    },
  });
}

/** Loads every island's map for the compass; one that fails is asked for again on the next join. */
async function loadIslandMaps() {
  const loaded = await Promise.allSettled(ISLANDS.map((island) => loadMap(island.map)));
  islandMaps = loaded.flatMap((each) => (each.status === 'fulfilled' ? [each.value.world] : []));
}

async function switchPlayer() {
  const ending = session;
  await leaveWorld();
  forgetSession();
  session = null;
  if (ending) await logout(ending.token);
  showProfiles(null);
}

const initialView = integerView(window.innerWidth, window.innerHeight);
const game = new Game({
  type: AUTO,
  parent: 'world',
  pixelArt: true,
  backgroundColor: '#8fd3ff',
  banner: false,
  // Phaser plays nothing: sound effects are Web Audio recipes (sound.ts), and "Read to me" one audio element of the page's own (clip-player.ts).
  audio: { noAudio: true },
  scale: { mode: Scale.NONE, width: initialView.width, height: initialView.height, zoom: initialView.zoom },
  scene: [scene, battles.scene, arena.scene],
});

window.addEventListener('resize', () => {
  const next = integerView(window.innerWidth, window.innerHeight);
  game.scale.setZoom(next.zoom);
  game.scale.resize(next.width, next.height);
});
// The top bar grows with the safe area at the top of a phone and when its row wraps.
const topBar = element<HTMLElement>('.hud');
new ResizeObserver(() => scene.coverTop(topBar.getBoundingClientRect().bottom)).observe(topBar, { box: 'border-box' });

void showMap(START_MAP);
// A device that signed in before goes straight back into the world.
if (session) enterWorld();
else showProfiles(null);

const round = (value: number) => Math.round(value * 100) / 100;
const players = (): TestPlayer[] =>
  view.shown(performance.now()).map((player) => ({
    id: player.id,
    name: player.name,
    avatar: player.avatar,
    self: player.self,
    connected: player.connected,
    inBattle: player.inBattle,
    duelling: player.duelling,
    watching: player.watching,
    trophy: player.trophy,
    talking: player.talking,
    trading: player.trading,
    skill: player.skill,
    x: player.tile.x,
    y: player.tile.y,
    moving: player.moving,
    facing: player.facing,
    drawn: { x: round(player.at.x), y: round(player.at.y) },
    walking: player.walking,
  }));
const worldDrawn = () => roomMap !== null && scene.mapId === roomMap && view.shown(performance.now()).some((player) => player.self);

installTestHook({
  snapshot: () => {
    const shown = profiles.state();
    const adding = pinSetup.state();
    return {
      screen: screen(),
      connection,
      language,
      protocol,
      playerCount,
      welcome: hud.state().welcome,
      toast: hud.state().toast,
      toastPicture: hud.state().toastPicture,
      hint: hint.shown(),
      talkHint: talkHint.shown() ? talks.starterNpc() : null,
      npcs: scene.drawnNpcs(),
      talk: talks.snapshot(performance.now()),
      storm: storyCues.snapshot(),
      scene: game.scene.getScenes(true)[0]?.scene.key ?? null,
      map: scene.mapId,
      players: players(),
      tags: names.boxes().map(({ name, x, y, width, height }) => ({ name, x: round(x), y: round(y), width: round(width), height: round(height) })),
      controls,
      marker: scene.markerTile,
      refusedMarker: scene.refusedTile,
      wakeFlag: scene.flagTile,
      predicted: view.predicted(),
      input: input.state(),
      profile: session?.profile ?? null,
      profiles: shown.profiles,
      notice: inWorld ? adding.notice : shown.notice,
      pinFor: shown.pinFor,
      nameWanted: shown.nameWanted,
      pinDigits: inWorld ? adding.pinDigits : shown.pinDigits,
      pinStep: adding.step,
      canAddPin,
      settingsOpen: settings.isOpen(),
      voice: { readToMe: playerSettings.readToMe(), ...clips.state() },
      turtle: playerSettings.turtle(),
      sounds: sound.state(),
      ...battles.snapshot(performance.now()),
      ...arena.snapshot(),
      ...duels.snapshot(performance.now()),
      ...trades.snapshot(performance.now()),
      ...story.snapshot(),
      ...skills.snapshot(performance.now()),
      ...jobs.snapshot(),
      ...bubbles.snapshot(),
      ...glides.snapshot(),
      ...stormEvents.snapshot(),
      ...greatStorm.snapshot(),
      spots: scene.drawnSpots(),
      looking: scene.lookingAt,
    };
  },
  isReady: () => {
    if (inWorld) return settled && !pinSetup.state().busy && (connection !== 'connected' || (protocol !== null && (worldDrawn() || mapFailed)));
    const shown = profiles.state();
    return shown.view !== 'loading' && !shown.busy && (scene.mapId !== null || mapFailed);
  },
  tileToScreen: (x, y) => (scene.mapId === null ? null : scene.tileToScreen(x, y)),
});
