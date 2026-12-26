import {
  AdditiveBlending,
  DoubleSide,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  Euler,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Quaternion,
  Raycaster,
  Scene,
  Spherical,
  Sprite,
  SpriteMaterial,
  SpotLight,
  Plane,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { AvatarEmoji } from "@shared/types";
import { createDust, DUST_SIZE, createEffects, createTimeline, ease, FLOOR_ORDER } from "./effects";
import { seatOrder, seatScale, voterAngles } from "./seating";
import type { RoundResult } from "../roundResult";
import { createChips } from "./chips";
import { createTokens, type Token } from "./tokens";
import { addTrim, cardStock, weave } from "./finishes";
import { cameraLayout, placeLabels, type Anchor, type Plate, type Preset } from "./layout";
import { createResolution } from "./resolution";
import { createTextures, readPalette } from "./textures";
import { createWarmup } from "./warmup";

export type TablePerson = { name: string; avatar?: AvatarEmoji | null; isAdmin: boolean };
export type TableVoter = TablePerson & { point?: string };

/** The room as the table shows it. Plain data: the scene works out what moved. */
export type TableRoom = {
  roomId: string;
  me: string;
  isVoter: boolean;
  /** Spectators aren't here: only voters have a place at the table. */
  voters: readonly TableVoter[];
  deck: readonly string[];
  revealed: boolean;
  canVote?: boolean;
};

/** What a finished round puts on the table for the team to talk about. */
export type TableDiscussion = {
  counts: RoundResult["counts"];
  /** The card being looked at: its stack stands out and everyone else dims. */
  focus: string | null;
  /** Whose seats are lit. */
  names: readonly string[];
};

export type TableHandlers = {
  /** The viewer clicked a card in hand or their own played card. */
  onPlay: (card: string) => void;
  /** A teammate was clicked. */
  onPickMember: (name: string) => void;
  /** A stack of vote chips was clicked. */
  onPickStack: (card: string) => void;
  /** Every card has turned over after a reveal. */
  onRevealed: () => void;
  onLabels: (plates: Plate[]) => void;
  onSound: (sound: "slide" | "land" | "flip" | "reaction", pan: number) => void;
  onDrag: (state: "play" | "withdraw" | "cancel" | null) => void;
};

type Seat = {
  name: string;
  isMe: boolean;
  index: number;
  angle: number;
  size: number;
  avatarAt: Vector3;
  slotAt: Vector3;
  group: Group;
  mat: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** A pool of light under the card, for someone the team should hear from. */
  spot: Mesh<PlaneGeometry, MeshBasicMaterial>;
  token: Token;
  label: Sprite;

  /** The viewer is the camera, so their own avatar only shows in the lobby. */
  visible: boolean;
  wobble: number;
  hover: number;
};

type Card = {
  group: Group;
  front: Mesh<PlaneGeometry, MeshStandardMaterial | MeshBasicMaterial>;
  /** The face on the table, under the lamp. */
  lit: MeshStandardMaterial;
  /** The face in the hand, which is held to the camera and not in the room's light. */
  unlit: MeshBasicMaterial;
  value: string;
  /** Bumped by whatever moves the card next, which cancels the move before it. */
  move: number;
  flying: boolean;
  faceUp: boolean;
  inHand: boolean;
  home: { x: number; y: number; z: number; tilt: number };
};

const TABLE_R = 5;
const FELT_R = 4.85;
const SLOT_R = 3.25;
/** The rail, where the avatar tokens stand. */
const SEAT_R = 5.08;
const RAIL_Y = 0.27;
const AVATAR_Y = 1.1;
const FLOOR_Y = -2.6;
const CARD_W = 0.8;
const CARD_H = 1.15;
const TABLE_CARD = 0.9;
const HAND_CARD = 0.45;
const HAND_Z = 3;
/** Between cards side by side, and the most a stacked hand may take up, in card sizes. */
const HAND_PITCH = 1.17;
const HAND_STACK = 1.35;
/** Gap between the hand's lowest card and the bottom of the screen. */
const HAND_MARGIN = 0.03;
/** How far a revealed card props itself up toward the viewer. */
const REVEAL_TILT = 0.62;
const REVEAL_LIFT = 0.36;

/** How far a lobby name hangs below its face. */
const LABEL_DROP = 0.88;

/** Render layers: the hand draws in a second pass, always on top. */
const WORLD = 0;
const HAND = 1;

/** The longest to wait for shaders before showing the table anyway. */
const WARM_MS = 4000;

const LOBBY_CAMERA = new Vector3(0, 6.5, 15.5);
const LOBBY_TARGET = new Vector3(0, 0.5, 0);

/** Company at the table behind the join form; gone once a room opens. */
const LOBBY_GUESTS: TablePerson[] = [
  { name: "Maya Chen", avatar: "🐙", isAdmin: false },
  { name: "Tom Ruiz", isAdmin: false },
  { name: "Priya", avatar: "🚀", isAdmin: false },
  { name: "Jonas", avatar: "🌵", isAdmin: false },
  { name: "Elle Park", isAdmin: false },
];

type Hit = Card | Seat | string | null;

const euler = new Euler(0, 0, 0, "YXZ");

function faceDownQuaternion(yaw: number) {
  return new Quaternion().setFromEuler(euler.set(Math.PI / 2, yaw, 0, "YXZ"));
}

/**
 * The 3D table: one canvas, one scene, kept across the lobby and the room.
 * The views hand it plain data (`showLobby`, `setRoom`) and it animates the
 * difference; it never reads the session or decides a room rule. Throws if
 * WebGL is unavailable.
 */
export function createTableScene(canvas: HTMLCanvasElement) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let still = motion.matches;
  const palette = readPalette();
  const abort = new AbortController();

  // ── Renderer, camera, light ──

  let frame: number | undefined;
  let dirtyShadow = true;
  let settling = 0;
  let lastFrame = 0;
  let warming = false;
  function wake() {
    if (!disposed && !warming && frame === undefined && !document.hidden)
      frame = requestAnimationFrame(render);
  }
  function settle() {
    settling = 0.55;
    wake();
  }
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  // Checking makes the browser finish each shader on the spot, stalling the page.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  const sharpest = Math.min(2, window.devicePixelRatio || 1);
  const resolution = createResolution(sharpest);
  let pixelRatio = sharpest;
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(0x09090b, 1);
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  const fog = new Fog(0x09090b, 20, 40);
  scene.fog = fog;
  const camera = new PerspectiveCamera(50, 1, 0.1, 120);
  camera.position.copy(LOBBY_CAMERA);
  scene.add(camera);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 6;
  controls.maxDistance = 90;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.25;
  controls.target.copy(LOBBY_TARGET);
  controls.autoRotateSpeed = 0.5;
  controls.enabled = false;

  const sky = new HemisphereLight(0xdde7ff, 0x0b0b0f, 0.75);
  const lamp = new SpotLight(0xffeed9, 185, 45, 0.62, 0.55, 1.5);
  lamp.position.set(1.5, 15, 3);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.bias = -0.0004;
  const fill = new DirectionalLight(0xa4caff, 0.75);
  fill.position.set(-6, 5, -7);
  const edge = new DirectionalLight(0x67ffd2, 0.45);
  edge.position.set(2, 2, -8);
  scene.add(edge);
  // Every light in both passes: three sets up all lit materials again whenever
  // the lights differ from the last pass, which would be twice a frame.
  for (const light of [sky, lamp, fill, edge]) light.layers.enableAll();
  scene.add(sky, lamp, lamp.target, fill);

  const textures = createTextures(palette, renderer.capabilities.getMaxAnisotropy());
  const timeline = createTimeline(still, wake);
  const effects = createEffects(scene, timeline, textures);

  // ── Table ──

  const flat = -Math.PI / 2;
  const cloth = weave();
  addTrim(scene, TABLE_R);
  const darkWood = new MeshStandardMaterial({ color: 0x1f1f23, roughness: 0.6, metalness: 0.2 });
  const tableTop = new Mesh(new CylinderGeometry(TABLE_R, TABLE_R * 0.96, 0.32, 96), darkWood);
  tableTop.position.y = -0.16;
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  const felt = new Mesh(
    new CircleGeometry(FELT_R, 96),
    new MeshStandardMaterial({
      map: textures.felt("", SLOT_R / FELT_R),
      roughness: 0.96,
      bumpMap: cloth,
      bumpScale: 0.012,
    }),
  );
  felt.rotation.x = flat;
  felt.position.y = 0.002;
  felt.receiveShadow = true;
  const rim = new Mesh(
    new TorusGeometry(TABLE_R, 0.26, 24, 128),
    new MeshStandardMaterial({
      color: 0x322b2b,
      roughness: 0.52,
      bumpMap: cloth,
      bumpScale: 0.006,
    }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.02;
  rim.castShadow = true;
  rim.receiveShadow = true;
  const glowRing = new Mesh(
    new TorusGeometry(FELT_R - 0.25, 0.022, 8, 160),
    new MeshBasicMaterial({ color: palette.hues.emerald, transparent: true, opacity: 0.65 }),
  );
  glowRing.rotation.x = Math.PI / 2;
  glowRing.position.y = 0.012;
  const pedestal = new Mesh(new CylinderGeometry(1.1, 1.9, 2.3, 48), darkWood);
  pedestal.position.y = -1.45;
  pedestal.castShadow = true;
  const floor = new Mesh(
    new CircleGeometry(40, 64),
    new MeshStandardMaterial({ color: 0x0d0d10, roughness: 1 }),
  );
  floor.rotation.x = flat;
  floor.position.y = FLOOR_Y;
  floor.receiveShadow = true;
  floor.renderOrder = FLOOR_ORDER;
  const floorGlow = new Mesh(
    new PlaneGeometry(26, 26),
    new MeshBasicMaterial({
      map: textures.floorGlow(),
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  floorGlow.rotation.x = flat;
  floorGlow.position.y = FLOOR_Y + 0.02;
  const dust = createDust(palette.hues.emerald, textures.speck(), pixelRatio);
  scene.add(tableTop, felt, rim, glowRing, pedestal, floor, floorGlow, dust);

  const tokens = createTokens(palette.hues.emerald);
  const chips = createChips(scene, timeline, textures, () => {
    dirtyShadow = true;
  });

  // ── State ──

  let room: TableRoom | null = null;
  let handlers: TableHandlers | null = null;
  let seats: Seat[] = [];
  /** Who sits where, in order, so arrivals don't reshuffle the table. */
  let order: string[] = [];
  let hand: Card[] = [];
  /** Cards on the table, by who played them. */
  const played = new Map<string, Card>();
  /** Bumped by each reveal and whenever one is undone, so a stale one stops. */
  let revealRun = 0;
  let flipped = false;
  let discussion: TableDiscussion | null = null;
  let hoveredCard: Card | null = null;
  let hoveredSeat: Seat | null = null;
  let hoveredStack: string | null = null;
  let disposed = false;

  const seatOf = (name: string) => seats.find((seat) => seat.name === name);

  // ── Cards ──

  const cardGeometry = new PlaneGeometry(CARD_W, CARD_H);
  const stock = cardStock(CARD_W, CARD_H);
  const stockMaterial = new MeshStandardMaterial({ color: 0xf7e6ca, roughness: 0.65 });
  const backMaterial = new MeshStandardMaterial({
    map: textures.cardBack(),
    emissive: 0xffffff,
    emissiveMap: textures.cardBack(),
    emissiveIntensity: 0.25,
    roughness: 0.5,
    alphaTest: 0.5,
  });

  function createCard(value: string): Card {
    const map = textures.cardFront(value, room?.deck ?? []);
    const lit = new MeshStandardMaterial({
      map,
      emissive: 0xffffff,
      emissiveMap: map,
      emissiveIntensity: 0.32,
      roughness: 0.5,
      alphaTest: 0.5,
    });
    const unlit = new MeshBasicMaterial({ map, alphaTest: 0.5 });
    const front = new Mesh<PlaneGeometry, Card["front"]["material"]>(cardGeometry, lit);
    const back = new Mesh(cardGeometry, backMaterial);
    front.position.z = 0.012;
    back.position.z = -0.012;
    back.rotation.y = Math.PI;
    const group = new Group();
    group.rotation.order = "YXZ";
    group.add(front, back, new Mesh(stock, stockMaterial));
    return {
      group,
      front,
      lit,
      unlit,
      value,
      move: 0,
      flying: false,
      faceUp: false,
      inHand: false,
      home: { x: 0, y: 0, z: 0, tilt: 0 },
    };
  }

  function setValue(card: Card, value: string) {
    if (card.value === value) return;
    card.value = value;
    const map = textures.cardFront(value, room?.deck ?? []);
    card.lit.map = card.lit.emissiveMap = card.unlit.map = map;
  }

  /** In the hand's overlay pass, or in the world where it casts a shadow. */
  function setLayer(card: Card, layer: number) {
    // Under the lamp, a hand seen from above would be bleached by it.
    dirtyShadow = true;
    card.front.material = layer === HAND ? card.unlit : card.lit;
    card.group.traverse((part) => {
      part.layers.set(layer);
      part.castShadow = layer === WORLD && part !== outline;
      // Held to the camera, a card shows only its face.
      if (part instanceof Mesh)
        part.visible = layer === WORLD || part === card.front || part === outline;
    });
  }

  function discard(card: Card) {
    dirtyShadow = true;
    card.move++;
    card.group.removeFromParent();
    card.lit.dispose();
    card.unlit.dispose();
  }

  /** Arcs a card to a pose. Resolves false if something else moved it first. */
  async function fly(
    card: Card,
    to: { position: Vector3; quaternion: Quaternion; scale: number },
    seconds: number,
    arc: number,
    curve = ease.outCubic,
  ) {
    const move = ++card.move;
    card.flying = true;
    const { group } = card;
    const from = {
      position: group.position.clone(),
      quaternion: group.quaternion.clone(),
      scale: group.scale.x,
    };
    await timeline.tween(
      seconds,
      (k) => {
        if (card.move !== move) return;
        dirtyShadow = true;
        group.position.lerpVectors(from.position, to.position, k);
        group.position.y += Math.sin(k * Math.PI) * arc;
        group.quaternion.slerpQuaternions(from.quaternion, to.quaternion, k);
        group.scale.setScalar(from.scale + (to.scale - from.scale) * k);
      },
      curve,
    );
    if (card.move !== move) return false;
    card.flying = false;
    return true;
  }

  const slotPose = (seat: Seat) => ({
    position: seat.slotAt,
    quaternion: faceDownQuaternion(seat.angle),
    scale: TABLE_CARD * seat.size,
  });

  /** Yaw that turns a card toward the viewer. */
  const cameraYaw = () =>
    Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);

  /** Where `flip` leaves a card. */
  const faceUpPose = (seat: Seat) => ({
    position: seat.slotAt.clone().setY(seat.slotAt.y + REVEAL_LIFT),
    quaternion: new Quaternion().setFromEuler(
      euler.set(REVEAL_TILT - Math.PI / 2, cameraYaw(), 0, "YXZ"),
    ),
    scale: TABLE_CARD * seat.size,
  });

  async function flip(card: Card, seat: Seat) {
    // Start from the actual pose even if Reveal interrupts the deal.
    const arrived = await fly(card, faceUpPose(seat), 0.62, 0.72, ease.inOutCubic);
    if (arrived && !disposed && !still)
      effects.ripple(seat.slotAt, textures.toneOf(card.value, room?.deck ?? []));
  }

  async function land(card: Card, seat: Seat, seconds: number, arc: number, color: string) {
    if (!(await fly(card, slotPose(seat), seconds, arc, ease.inOutCubic))) return;
    if (!still) effects.ripple(seat.slotAt, color);
    if (seat.isMe && !disposed) handlers?.onSound("land", 0);
    // Played into a round that is already face up.
    if (flipped) {
      card.faceUp = true;
      await flip(card, seat);
    }
  }

  // ── The viewer's hand ──

  const handGroup = new Group();
  camera.add(handGroup);

  let handScale = HAND_CARD;
  let handLift = 0.25;

  function buildHand() {
    cancelDrag();
    highlightCard(null);
    for (const card of hand) discard(card);
    if (room) played.delete(room.me);
    hoveredCard = null;
    hand = !room?.isVoter
      ? []
      : room.deck.map((value) => {
          const card = createCard(value);
          card.inHand = true;
          setLayer(card, HAND);
          card.group.scale.setScalar(handScale);
          card.group.position.set(0, -3, -HAND_Z);
          handGroup.add(card.group);
          return card;
        });
    layoutHand();
  }

  /**
   * One fanned row, or two flat ones where that leaves the cards bigger, as on
   * a phone. Cards never overlap: every value has to be readable to be picked.
   */
  function layoutHand() {
    settle();
    const held = hand.filter((card) => card.inHand);
    if (!held.length) return;
    const viewHeight = 2 * HAND_Z * Math.tan(MathUtils.degToRad(camera.fov / 2));
    const viewWidth = viewHeight * camera.aspect;
    const fit = (perRow: number) => (viewWidth * 0.9) / (CARD_W * (1 + (perRow - 1) * HAND_PITCH));
    const single = Math.min(HAND_CARD, fit(held.length));
    const stacked = Math.min(
      (HAND_CARD * HAND_STACK) / (1 + HAND_PITCH),
      fit(Math.ceil(held.length / 2)),
    );
    const twoRows = stacked > single;
    handScale = twoRows ? stacked : single;
    // A lifted card in the lower row would cover the one above it.
    handLift = twoRows ? 0.06 : 0.25;

    const topRow = twoRows ? Math.floor(held.length / 2) : 0;
    const pitch = handScale * HAND_PITCH;
    const bottom = -viewHeight / 2 + HAND_MARGIN;
    held.forEach((card, i) => {
      const above = i < topRow;
      const count = above ? topRow : held.length - topRow;
      const middle = Math.max(1, count - 1) / 2;
      const offset = (above ? i : i - topRow) - (count - 1) / 2;
      // The fan sags toward its ends by the same amount however many cards it
      // holds, and the lowest card still clears the bottom of the screen.
      const sag = twoRows ? 0 : 0.08;
      const tilt = twoRows ? 0 : Math.min(0.05, 0.2 / middle);
      const halfHeight =
        (CARD_H * Math.cos(tilt * middle) + CARD_W * Math.sin(tilt * middle)) * (handScale / 2);
      card.home = {
        x: offset * CARD_W * pitch,
        y: bottom + halfHeight + sag - sag * (offset / middle) ** 2 + (above ? CARD_H * pitch : 0),
        z: -HAND_Z + i * 0.003,
        tilt: -offset * tilt,
      };
    });
  }

  const handPosition = new Vector3();
  const handRotation = new Quaternion();
  function updateHand(dt: number) {
    const pull = still ? 1 : 1 - Math.exp(-dt * 14);
    for (const card of hand) {
      if (!card.inHand || drag?.card === card) continue;
      const { home, group } = card;
      const lifted = card === (focusedCard ?? hoveredCard);
      handPosition.set(
        home.x +
          (hoveredCard?.inHand && !lifted && Math.abs(home.y - hoveredCard.home.y) < 0.12
            ? Math.sign(home.x - hoveredCard.home.x) * handScale * 0.04
            : 0),
        home.y + (lifted ? CARD_H * handScale * handLift : 0),
        home.z + (lifted ? 0.15 : 0),
      );
      group.position.lerp(handPosition, pull);
      handRotation.setFromEuler(euler.set(lifted ? 0 : -0.1, 0, lifted ? 0 : home.tilt, "YXZ"));
      group.quaternion.slerp(handRotation, pull);
      const scale = lifted ? handScale * 1.12 : handScale;
      group.scale.setScalar(group.scale.x + (scale - group.scale.x) * pull);
    }
  }

  function returnToHand(card: Card) {
    cancelDrag();
    card.move++;
    card.flying = false;
    card.faceUp = false;
    card.inHand = true;
    handGroup.attach(card.group);
    setLayer(card, HAND);
  }

  // ── Seats ──

  function createSeat(
    person: TablePerson,
    place: {
      isMe: boolean;
      index: number;
      angle: number;
      size: number;
      visible: boolean;
    },
  ): Seat {
    const { isMe, angle, size, visible } = place;
    const direction = new Vector3(Math.sin(angle), 0, Math.cos(angle));
    const avatarAt = direction.clone().multiplyScalar(SEAT_R).setY(AVATAR_Y);
    const slotAt = direction.clone().multiplyScalar(SLOT_R).setY(0.03);
    const hue = palette.hueOf(person.name);
    const group = new Group();

    const mat = new Mesh(
      new PlaneGeometry(1.05 * size, 1.35 * size),
      new MeshBasicMaterial({
        map: textures.placeMat(hue, isMe && !visible),
        transparent: true,
        depthWrite: false,
      }),
    );
    mat.rotation.order = "YXZ";
    mat.rotation.set(flat, angle, 0);
    mat.position.set(slotAt.x, 0.006, slotAt.z);

    const spot = new Mesh(
      new PlaneGeometry(2.5 * size, 2.5 * size),
      new MeshBasicMaterial({
        map: textures.speck(),
        color: palette.hues.amber,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    spot.rotation.x = flat;
    spot.position.set(slotAt.x, 0.008, slotAt.z);
    spot.visible = false;

    const token = tokens.create(hue, textures.avatar(person.name, person.avatar), size);
    token.group.position.copy(direction).multiplyScalar(SEAT_R).setY(RAIL_Y);
    token.group.visible = visible;
    const label = new Sprite(
      new SpriteMaterial({
        map: room ? null : textures.label(person.name, person.isAdmin),
        depthWrite: false,
      }),
    );

    label.scale.set(2 * size, 0.5 * size, 1);
    // Only the decorative lobby seats use a texture for their names.
    label.material.depthTest = false;
    label.center.set(0.5, 0.5 + LABEL_DROP / 0.5);
    label.position.copy(avatarAt);
    label.visible = !room;
    group.add(mat, spot, token.group, label);
    scene.add(group);

    return {
      name: person.name,
      isMe,
      index: place.index,
      angle,
      size,
      avatarAt,
      slotAt,
      group,
      mat,
      spot,
      token,
      label,

      visible,
      wobble: 0,
      hover: 0,
    };
  }

  function clearSeats() {
    for (const seat of seats) {
      seat.group.removeFromParent();
      seat.token.dispose();
      seat.label.material.dispose();
      for (const { geometry, material } of [seat.mat, seat.spot]) {
        geometry.dispose();
        material.dispose();
      }
    }
    dirtyShadow = true;
    seats = [];
    hoveredSeat = null;
  }

  function retainTableTextures() {
    textures.retainTable(
      new Set([
        felt.material.map,
        ...seats.flatMap(({ token, label }) => [token.face, label.material.map]),
      ]),
    );
  }

  function arrangeSeats(next: TableRoom) {
    const others = next.voters.filter((voter) => voter.name !== next.me);
    order = seatOrder(
      order,
      others.map((voter) => voter.name),
    );
    const wobbles = new Map(seats.map((seat) => [seat.name, seat.wobble]));
    clearSeats();

    const size = seatScale(others.length);
    const angles = voterAngles(others.length);
    const self = next.voters.find(({ name }) => name === next.me);
    if (self) {
      seats.push(createSeat(self, { isMe: true, index: 0, angle: 0, size, visible: false }));
    }
    order.forEach((name, i) => {
      const voter = others.find((other) => other.name === name)!;
      seats.push(
        createSeat(voter, {
          isMe: false,
          index: i + 1,
          angle: angles[i],
          size,
          visible: true,
        }),
      );
    });
    for (const seat of seats) seat.wobble = wobbles.get(seat.name) ?? 0;

    // Cards already down follow their seat to its new place.
    for (const [name, card] of played) {
      const seat = seatOf(name);
      if (!seat) continue;
      // Replacing an incoming flight cancels its landing, including the flip
      // for a late vote. Let the replacement complete that landing instead.
      if (card.flying && !card.faceUp && flipped) {
        void land(card, seat, 0.5, 0.2, seat.isMe ? palette.hues.emerald : palette.hueOf(name));
      } else {
        void fly(card, card.faceUp ? faceUpPose(seat) : slotPose(seat), 0.5, 0.2);
      }
    }
    const admin = next.voters.find(({ isAdmin }) => isAdmin);
    chips.moveDealer(admin ? (seatOf(admin.name)?.angle ?? null) : null);
    lightDiscussion();
  }

  // ── Discussion ──

  /** Raises the round's chips and lights whoever should speak. Null clears both. */
  function showDiscussion(next: TableDiscussion | null) {
    discussion = next;
    if (!next) hoveredStack = null;
    chips.display(next?.counts ?? [], room?.deck ?? [], next?.focus ?? null);
    lightDiscussion();
    settle();
  }

  function lightDiscussion() {
    const lit = new Set(discussion?.names);
    const isDim = (name: string) => !!discussion?.focus && !lit.has(name);
    for (const seat of seats) {
      seat.spot.visible = lit.has(seat.name);
      seat.token.setDim(isDim(seat.name));
    }
    const shade = (card: Card, dim: boolean) => {
      card.lit.color.setScalar(dim ? 0.35 : 1);
      card.lit.emissiveIntensity = dim ? 0.1 : 0.32;
    };
    for (const card of hand) shade(card, false);
    for (const [name, card] of played) shade(card, isDim(name));
  }

  /** The canvas's own size: iOS shrinks window.innerWidth while the page is
   * zoomed, but the canvas and the labels over it keep their layout size. */
  function viewport() {
    return { w: Math.max(1, canvas.clientWidth), h: Math.max(1, canvas.clientHeight) };
  }

  const projected = new Vector3();
  function projectSeats() {
    if (!room || !handlers) return;
    const anchors: Anchor[] = [];
    const { w, h } = viewport();
    for (const seat of seats) {
      if (!seat.visible) continue;
      seat.token.centre(projected).applyMatrix4(camera.matrixWorldInverse);
      if (projected.z >= 0) continue;
      const radius =
        (seat.token.radius * h * camera.projectionMatrix.elements[5]) / (-2 * projected.z);
      projected.applyMatrix4(camera.projectionMatrix);
      anchors.push({
        name: seat.name,
        x: ((1 + projected.x) * w) / 2,
        y: ((1 - projected.y) * h) / 2,
        radius,
        far: Math.cos(seat.angle - cameraYaw()) < -0.3,
      });
    }
    handlers.onLabels(placeLabels(anchors, w, h, room.isVoter ? h * (w < h ? 0.27 : 0.23) : 12));
  }

  const towardCamera = new Vector3();
  function updateSeats(dt: number, time: number) {
    const yaw = cameraYaw();
    for (const seat of seats) {
      if (!seat.visible) continue;
      const { index } = seat;
      const bob = still || room ? 0 : Math.sin(time * 1.5 + index * 1.3) * 0.07;
      const target = seat === hoveredSeat || seat.spot.visible ? 1 : 0;
      seat.hover += (target - seat.hover) * (still ? 1 : 1 - Math.exp(-dt * 12));
      seat.wobble = Math.max(0, seat.wobble - dt * 1.4);
      const wobble = still ? 0 : seat.wobble;
      const bounce = 0.22 * wobble * Math.abs(Math.sin(time * 18));
      seat.token.pose(
        camera.position,
        yaw,
        bob + 0.15 * seat.hover,
        1 + 0.12 * seat.hover + bounce,
        Math.sin(time * 26) * 0.35 * wobble,
      );
      if (room) continue;
      // Keep lobby captions in front of the tokens.
      seat.token.centre(seat.label.position);
      towardCamera.copy(camera.position).sub(seat.label.position).setLength(0.05);
      seat.label.position.add(towardCamera);
    }
    // Brighten the viewer’s place when a card is over the felt.
    const own = seats.find((seat) => seat.isMe && !seat.visible);
    if (own) {
      own.mat.material.opacity = drag?.valid ? 1 : played.has(own.name) || still ? 0.75 : 0.9;
    }
  }

  // ── Room ──

  const faceKey = (people: readonly TablePerson[]) =>
    people
      .map(({ name, avatar, isAdmin }) => JSON.stringify([name, avatar, isAdmin]))
      .sort()
      .join();
  const rosterKey = (view: TableRoom) => [view.me, view.isVoter, faceKey(view.voters)].join("|");

  function setRoom(next: TableRoom) {
    settle();
    if (!next.canVote || next.revealed !== room?.revealed || next.deck !== room?.deck) cancelDrag();
    const prev = room;
    if (
      drag &&
      next.voters.find((v) => v.name === next.me)?.point !==
        prev?.voters.find((v) => v.name === next.me)?.point
    )
      cancelDrag();
    room = next;
    if (prev?.isVoter !== next.isVoter) frameCamera();
    if (prev?.roomId !== next.roomId) {
      felt.material.map = textures.felt(next.roomId, SLOT_R / FELT_R);
    }
    if (prev?.deck !== next.deck || prev.isVoter !== next.isVoter) buildHand();
    if (!prev || prev.roomId !== next.roomId || rosterKey(prev) !== rosterKey(next)) {
      cancelDrag();
      arrangeSeats(next);
      retainTableTextures();
    }

    if (!next.revealed && prev?.revealed) {
      revealRun++;
      flipped = false;
      // Hidden again without a new round: turn the cards back over.
      for (const [name, card] of played) {
        const seat = seatOf(name);
        if (!card.faceUp || !seat) continue;
        card.faceUp = false;
        void fly(card, slotPose(seat), 0.6, 0.6);
      }
    }
    syncCards(next);
    for (const seat of seats) seat.token.setReady(played.has(seat.name));
    lightDiscussion();

    if (next.revealed && !prev?.revealed) void reveal();
  }

  function syncCards(next: TableRoom) {
    const votes = new Map(
      next.voters.flatMap(({ name, point }) => (point == null ? [] : [[name, point] as const])),
    );
    for (const [name, card] of played) {
      const mine = name === next.me;
      if (votes.has(name) && (!mine || votes.get(name) === card.value)) continue;
      played.delete(name);
      if (mine) returnToHand(card);
      // One card pulled back goes to its owner; a whole round is swept up.
      else void sweep(card, votes.size ? seatOf(name)?.avatarAt : undefined);
    }
    for (const [name, value] of votes) {
      const seat = seatOf(name);
      const card = played.get(name);
      if (!seat) continue;
      // Hidden votes arrive masked; the real value is drawn as a card turns.
      if (card) {
        if (flipped) setValue(card, value);
      } else if (seat.isMe) playFromHand(value, seat);
      else deal(value, seat);
    }
    layoutHand();
  }

  function playFromHand(value: string, seat: Seat) {
    const card = hand.find((held) => held.inHand && held.value === value);
    if (!card) return;
    if (hoveredCard === card) hoveredCard = null;
    card.inHand = false;
    scene.attach(card.group);
    setLayer(card, WORLD);
    played.set(seat.name, card);
    handlers?.onSound("slide", 0);
    void land(card, seat, 0.45, 0.85, palette.hues.emerald);
  }

  function deal(value: string, seat: Seat) {
    const card = createCard(value);
    setLayer(card, WORLD);
    card.group.position.copy(seat.avatarAt);
    card.group.quaternion.copy(faceDownQuaternion(seat.angle + Math.PI));
    card.group.scale.setScalar(0.2);
    scene.add(card.group);
    played.set(seat.name, card);
    seat.wobble = 0.45;
    void land(card, seat, 0.48, 0.9, palette.hueOf(seat.name));
  }

  async function sweep(card: Card, to = new Vector3(0, 0.05, 0)) {
    const pose = { position: to, quaternion: faceDownQuaternion(0), scale: TABLE_CARD * 0.25 };
    await fly(card, pose, 0.55, 0.5);
    discard(card);
    wake();
  }

  async function reveal() {
    const run = ++revealRun;
    flipped = true;
    if (played.size) handlers?.onSound("flip", 0);
    const turns: Promise<void>[] = [];
    for (const seat of seats) {
      const card = played.get(seat.name);
      if (!card) continue;
      const vote = room?.voters.find(({ name }) => name === seat.name)?.point;
      if (vote != null) setValue(card, vote);
      card.faceUp = true;
      turns.push(flip(card, seat));
    }
    await Promise.all(turns);
    if (!disposed && run === revealRun) handlers?.onRevealed();
  }

  /** Clears the table without ceremony. */
  function clearRoom() {
    cancelDrag();
    focusedCard = null;
    revealRun++;
    flipped = false;
    for (const [name, card] of played) if (name !== room?.me) discard(card);
    played.clear();
    showDiscussion(null);
    chips.moveDealer(null);
    highlightCard(null);
    for (const card of hand) discard(card);
    hand = [];
    order = [];
    room = null;
    handlers = null;
    hoveredCard = null;
    canvas.style.cursor = "";
  }

  // ── Lobby ──

  /** The viewer takes a seat among stand-ins, wearing what the form says. */
  function showLobby(me: { name: string; avatar: AvatarEmoji | null }) {
    wake();
    const name = me.name || "You";
    if (room) {
      clearRoom();
      panel = false;
      frameCamera();
      clearSeats();
      felt.material.map = textures.felt("", SLOT_R / FELT_R);
    }
    if (!seats.length) {
      const angles = [0, ...voterAngles(LOBBY_GUESTS.length)];
      seats = [{ name, avatar: me.avatar, isAdmin: false }, ...LOBBY_GUESTS].map((person, i) =>
        createSeat(person, {
          isMe: i === 0,
          index: i,
          angle: angles[i],
          size: 1,
          visible: true,
        }),
      );
      retainTableTextures();
      return;
    }
    const [own] = seats;
    const hue = palette.hueOf(name);
    own.token.setFace(textures.avatar(name, me.avatar), hue);
    own.label.material.map = textures.label(name, false);
    own.mat.material.map = textures.placeMat(hue, false);
    own.wobble = 0.6;
    retainTableTextures();
  }

  // ── Camera ──

  let swoopRun = 0;
  /** Swings around the table rather than cutting through it. */
  async function swoop(position: Vector3, target: Vector3, seconds: number) {
    const run = ++swoopRun;
    controls.enabled = false;
    controls.autoRotate = false;
    const fromTarget = controls.target.clone();
    const from = new Spherical().setFromVector3(camera.position.clone().sub(fromTarget));
    const to = new Spherical().setFromVector3(position.clone().sub(target));
    const turn = Math.atan2(Math.sin(to.theta - from.theta), Math.cos(to.theta - from.theta));
    const at = new Spherical();
    await timeline.tween(seconds, (k) => {
      if (run !== swoopRun) return;
      at.set(
        from.radius + (to.radius - from.radius) * k,
        from.phi + (to.phi - from.phi) * k,
        from.theta + turn * k,
      );
      controls.target.lerpVectors(fromTarget, target, k);
      camera.position.setFromSpherical(at).add(controls.target);
      camera.lookAt(controls.target);
    });
    return run === swoopRun;
  }

  async function enterLobby() {
    if (await swoop(LOBBY_CAMERA, LOBBY_TARGET, 1.3)) controls.autoRotate = !still;
  }

  let preset: Preset = "Auto";
  let panel = false;
  function layout(voter: boolean) {
    const { w, h } = viewport();
    return cameraLayout(preset, w, h, voter, panel);
  }

  async function takeSeat(isVoter: boolean, seconds = 0.65, next: Preset = preset) {
    preset = next;
    frameCamera();
    const { distance, elevation, orbit } = layout(isVoter);
    controls.maxDistance = Math.max(40, distance * 2);
    const arrived = await swoop(
      new Vector3(0, Math.sin(elevation), Math.cos(elevation)).multiplyScalar(distance),
      new Vector3(),
      seconds,
    );
    if (arrived) controls.enabled = orbit;
  }

  function showResults(open: boolean) {
    if (panel === open) return;
    const previous = layout(!!room?.isVoter);
    panel = open;
    const next = layout(!!room?.isVoter);
    if (previous.offsetX === next.offsetX) return;
    frameCamera();
    camera.position
      .sub(controls.target)
      .multiplyScalar(next.distance / previous.distance)
      .add(controls.target);
    settle();
  }

  // ── Reactions ──

  const beforeCamera = (x: number, y: number, z: number) => {
    camera.updateMatrixWorld();
    return new Vector3(x, y, z).applyMatrix4(camera.matrixWorld);
  };

  /**
   * Shows a reaction thrown at nobody, in front of its sender's face. The
   * viewer and spectators have none at the table: the view shows the former.
   */
  function popReaction(emoji: string, from: string) {
    const seat = seatOf(from);
    if (!seat?.visible) return;
    seat.wobble = 0.45;
    effects.pop(emoji, seat.avatarAt, still);
  }

  /**
   * Throws a reaction from its sender to its target. Resolves as it lands:
   * the view owns the splat when it lands on the viewer.
   */
  async function throwReaction(emoji: string, from: string, target: string) {
    const origin =
      from === room?.me
        ? beforeCamera(0, -1, -2.6)
        : // Spectators have no seat: theirs come in from beyond the table.
          (seatOf(from)?.avatarAt.clone() ?? new Vector3(0, 3, -9));
    const atViewer = target === room?.me;
    handlers?.onSound("reaction", MathUtils.clamp(origin.clone().project(camera).x, -1, 1));
    // A spectator, or someone who left as it flew, has no seat to hit.
    const centre = new Vector3(0, 0.6, 0);
    await effects.lob(emoji, origin, () =>
      atViewer ? beforeCamera(0, -0.1, -2.2) : (seatOf(target)?.avatarAt ?? centre),
    );
    if (disposed) return;
    if (atViewer) {
      if (!still) canvas.animate({ translate: ["0", "4px -3px", "-4px 2px", "2px 3px", "0"] }, 350);
      return;
    }
    const seat = seatOf(target);
    if (seat) seat.wobble = 1;
    if (!still) effects.burst(emoji, seat?.avatarAt ?? centre);
  }

  function celebrate() {
    if (!still) effects.confetti(Object.values(palette.hues), FELT_R, FLOOR_Y + 0.05);
  }

  // ── Pointer ──

  const ray = new Raycaster();
  const pointer = new Vector2();
  function aim(event: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -((event.clientY - box.top) / box.height) * 2 + 1,
    );
    ray.setFromCamera(pointer, camera);
  }
  /** What is under the pointer; a string is the card a stack of chips stands for. */
  function pick(event: PointerEvent): Hit {
    if (!room) return null;
    aim(event);
    ray.layers.set(HAND);
    const onHand = ray.intersectObjects(handGroup.children)[0]?.object.parent;
    if (onHand) return hand.find((card) => card.group === onHand) ?? null;
    ray.layers.set(WORLD);
    const own = played.get(room.me);
    if (own && ray.intersectObject(own.group).length) return own;
    const shown = seats.filter((seat) => seat.visible);
    const onToken = ray.intersectObjects(shown.map((seat) => seat.token.medal))[0];
    const onStack = chips.pick(ray);
    if (onStack && !(onToken && onToken.distance < onStack.distance)) return onStack.value;
    return shown.find((seat) => seat.token.medal === onToken?.object.parent) ?? null;
  }
  const isCard = (hit: Hit): hit is Card => !!hit && typeof hit === "object" && "inHand" in hit;

  let focusedCard: Card | null = null;
  let pressed: { id: number; x: number; y: number; hit: Hit } | null = null;
  let drag: { card: Card; valid: boolean; withdrawing: boolean; restore: () => void } | null = null;
  const listen = { signal: abort.signal };
  const tablePlane = new Plane(new Vector3(0, 1, 0), 0);
  const drop = new Vector3();

  function cancelDrag() {
    const start = pressed;
    pressed = null;
    if (drag) {
      drag.restore();
      drag = null;
      handlers?.onDrag(null);
      canvas.style.cursor = "";
      settle();
    }
    if (start && isCard(start.hit) && canvas.hasPointerCapture(start.id))
      canvas.releasePointerCapture(start.id);
  }

  function moveCard(event: PointerEvent, card: Card) {
    if (!drag) {
      const withdrawing = !card.inHand;
      const { group } = card;
      const home = group.position.clone(),
        rotation = group.quaternion.clone(),
        scale = group.scale.clone();
      if (withdrawing) {
        handGroup.attach(group);
        setLayer(card, HAND);
      }
      drag = {
        card,
        valid: false,
        withdrawing,
        restore: () => {
          if (!withdrawing) return;
          scene.add(group);
          setLayer(card, WORLD);
          group.position.copy(home);
          group.quaternion.copy(rotation);
          group.scale.copy(scale);
        },
      };
    }
    aim(event);
    const point = ray.ray.intersectPlane(tablePlane, drop);
    drag.valid = drag.withdrawing
      ? pointer.y >= -1 && pointer.y < -0.56 && Math.abs(pointer.x) <= 1
      : !!point && point.length() <= FELT_R && Math.abs(pointer.x) <= 1 && Math.abs(pointer.y) <= 1;
    handlers?.onDrag(drag.valid ? (drag.withdrawing ? "withdraw" : "play") : "cancel");
    const local = drop.set(pointer.x, pointer.y, 0).unproject(camera);
    camera.worldToLocal(local);
    local.multiplyScalar(-HAND_Z / local.z);
    card.group.position.copy(local).sub(handGroup.position);
    card.group.rotation.set(-0.12, 0, 0);
    card.group.scale.setScalar(handScale * 1.06);
    canvas.style.cursor = "grabbing";
    wake();
  }

  // Grab cards before OrbitControls sees pointerdown. Outside a card, native
  // orbit and pinch gestures retain ownership of the entire gesture.
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || event.button !== 0) {
        cancelDrag();
        return;
      }
      const hit = pick(event);
      pressed = { id: event.pointerId, x: event.clientX, y: event.clientY, hit };
      if (isCard(hit) && room?.canVote && !hit.flying) {
        event.stopImmediatePropagation();
        canvas.setPointerCapture(event.pointerId);
      }
    },
    { ...listen, capture: true },
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (pressed && pressed.id === event.pointerId) {
        const { hit, x, y } = pressed;
        if (drag || Math.hypot(event.clientX - x, event.clientY - y) > 6) {
          if (isCard(hit) && !hit.flying && room?.canVote) moveCard(event, hit);
          else pressed = null;
        }
        return;
      }
      if (event.pointerType === "touch" || drag) return;
      const hit = pick(event);
      const card = isCard(hit) && room?.canVote ? hit : null;
      const stack = typeof hit === "string" ? hit : null;
      const seat = hit && typeof hit === "object" && !isCard(hit) ? hit : null;
      if (card === hoveredCard && seat === hoveredSeat && stack === hoveredStack) return;
      hoveredStack = stack;
      hoveredCard = card;
      hoveredSeat = seat;
      canvas.style.cursor = hoveredCard ? "grab" : hoveredSeat || hoveredStack ? "pointer" : "";
      settle();
    },
    listen,
  );
  canvas.addEventListener(
    "pointerup",
    (event) => {
      const start = pressed;
      if (!start || start.id !== event.pointerId) return;
      if (drag) moveCard(event, drag.card);
      const hit = start.hit;
      const valid = drag
        ? drag.valid
        : Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 6 && pick(event) === hit;
      cancelDrag();
      if (!valid || !hit) return;
      if (typeof hit === "string") handlers?.onPickStack(hit);
      else if (isCard(hit)) {
        if (room?.canVote) handlers?.onPlay(hit.value);
      } else handlers?.onPickMember(hit.name);
    },
    listen,
  );
  canvas.addEventListener("pointercancel", cancelDrag, listen);
  canvas.addEventListener("lostpointercapture", cancelDrag, listen);
  window.addEventListener("blur", cancelDrag, listen);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") cancelDrag();
    },
    listen,
  );
  canvas.addEventListener(
    "pointerleave",
    () => {
      hoveredCard = null;
      hoveredSeat = null;
      hoveredStack = null;
      if (!drag) canvas.style.cursor = "";
      settle();
    },
    listen,
  );

  // A high-contrast border remains visible when the focused card has
  // already left the hand. Reparent it so it follows the card through play.
  const outline = new Mesh(
    new PlaneGeometry(CARD_W + 0.085, CARD_H + 0.085),
    new MeshBasicMaterial({ color: 0xfff1a6, side: DoubleSide }),
  );
  function highlightCard(value: string | null) {
    focusedCard = hand.find((card) => card.value === value) ?? null;
    outline.removeFromParent();
    outline.castShadow = false;
    if (focusedCard) focusedCard.group.add(outline);
    settle();
  }

  // ── Loop ──
  function frameCamera() {
    const { w, h } = viewport();
    camera.aspect = w / h;
    const { offsetX, offsetY, distance } = layout(!!room?.isVoter);
    if (room) camera.setViewOffset(w, h, offsetX, offsetY, w, h);
    else camera.clearViewOffset();
    // The hand is held at a fixed depth. Cancel the world projection shift.
    const unit = (2 * HAND_Z * Math.tan(MathUtils.degToRad(camera.fov / 2))) / h;
    handGroup.position.set(room ? offsetX * unit : 0, room ? -offsetY * unit : 0, 0);
    fog.near = room ? distance + 6 : 20;
    fog.far = room ? distance + 28 : 40;
    camera.updateProjectionMatrix();
  }
  function resize() {
    cancelDrag();
    const { w, h } = viewport();
    renderer.setSize(w, h, false);
    frameCamera();
    if (room) void takeSeat(room.isVoter, 0);
    layoutHand();
  }
  window.addEventListener("resize", resize, listen);
  controls.addEventListener("change", wake);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        cancelDrag();
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = undefined;
      } else {
        lastFrame = 0;
        settle();
      }
    },
    listen,
  );
  motion.addEventListener(
    "change",
    (event) => {
      still = event.matches;
      timeline.setStill(still);
      controls.autoRotate = !room && !still;
      settle();
    },
    listen,
  );
  canvas.addEventListener(
    "webglcontextrestored",
    () => {
      dirtyShadow = true;
      settle();
    },
    listen,
  );
  resize();

  /** Compiles every shader the table will use, without holding up the page. */
  async function warm() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    warming = true;
    const stand = createWarmup(textures.speck(), backMaterial);
    scene.add(stand);
    // A driver that never reports back only costs the head start.
    await Promise.race([
      renderer.compileAsync(scene, camera),
      new Promise((resolve) => setTimeout(resolve, WARM_MS)),
    ]);
    warming = false;
    if (disposed) return;
    dirtyShadow = true;
    render(performance.now());
    stand.visible = false;
  }

  /** Fewer pixels while a slow GPU animates, and all of them once it rests. */
  function setPixelRatio(next: number) {
    if (next === pixelRatio) return;
    pixelRatio = next;
    renderer.setPixelRatio(next);
    dust.material.size = DUST_SIZE * next;
  }

  function render(now: number) {
    frame = undefined;
    if (disposed || document.hidden) return;
    if (lastFrame) resolution.sample(now - lastFrame);
    const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 1 / 60;
    lastFrame = now;
    timeline.advance(dt);
    updateHand(dt);
    updateSeats(dt, now / 1000);
    chips.orient(cameraYaw());
    if (focusedCard) {
      outline.layers.set(focusedCard.inHand || drag?.card === focusedCard ? HAND : WORLD);
      outline.position.z = focusedCard.inHand || focusedCard.faceUp ? -0.016 : 0.016;
    }
    if (!still && !room) dust.rotation.y += dt * 0.02;
    glowRing.material.opacity = drag?.valid
      ? 1
      : room || still
        ? 0.55
        : 0.45 + 0.25 * Math.sin(now * 0.0012);
    controls.update(dt);
    settling -= dt;
    if (timeline.active || (!still && (!room || settling > 0))) wake();
    // Nothing left to move, so this frame is the one that stays on screen.
    setPixelRatio(frame === undefined && !drag ? sharpest : resolution.ratio);
    renderer.clear();
    renderer.shadowMap.needsUpdate = dirtyShadow;
    dirtyShadow = false;
    renderer.render(scene, camera);
    projectSeats();
    if (handGroup.children.length) {
      renderer.clearDepth();
      camera.layers.set(HAND);
      renderer.render(scene, camera);
      camera.layers.set(WORLD);
    }
    if (frame === undefined) lastFrame = 0;
  }

  function dispose() {
    disposed = true;
    abort.abort();
    if (frame !== undefined) cancelAnimationFrame(frame);
    outline.removeFromParent();
    outline.geometry.dispose();
    outline.material.dispose();
    cloth.dispose();
    stock.dispose();
    stockMaterial.dispose();
    controls.dispose();
    clearRoom();
    clearSeats();
    chips.dispose();
    tokens.dispose();
    scene.traverse((part) => {
      if (part instanceof Sprite) {
        part.material.dispose();
        return;
      }
      if (part instanceof InstancedMesh) part.dispose();
      if (!(part instanceof Mesh || part instanceof Points)) return;
      part.geometry.dispose();
      for (const material of [part.material].flat()) material.dispose();
    });
    cardGeometry.dispose();
    backMaterial.dispose();
    lamp.dispose();
    textures.dispose();
    renderer.dispose();
  }

  return {
    celebrate,
    dispose,
    enterLobby,
    highlightCard,
    setHandlers: (next: TableHandlers) => {
      handlers = next;
    },
    setRoom,
    showDiscussion,
    showLobby,
    showResults,
    takeSeat,
    popReaction,
    throwReaction,
    warm,
  };
}

export type TableScene = ReturnType<typeof createTableScene>;
