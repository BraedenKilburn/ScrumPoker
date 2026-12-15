import {
  AdditiveBlending,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  Euler,
  Fog,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFSoftShadowMap,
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
  Timer,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { AvatarEmoji } from "@shared/types";
import { createDust, createEffects, createTimeline, ease } from "./effects";
import { seatOrder, seatScale, voterAngles } from "./seating";
import { createTextures, readPalette, type Badge } from "./textures";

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
};

export type TableHandlers = {
  /** The viewer clicked a card in hand or their own played card. */
  onPlay: (card: string) => void;
  /** A teammate was clicked. */
  onPickMember: (name: string) => void;
  /** Every card has turned over after a reveal. */
  onRevealed: () => void;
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
  face: Sprite;
  label: Sprite;
  badge: Sprite;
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
const SEAT_R = 6.1;
const AVATAR_Y = 1.5;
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

/** How far a name hangs below its face, and a badge out from its middle. */
const LABEL_DROP = 0.88;
const BADGE_OFFSET = 0.58;

/** Render layers: the hand draws in a second pass, always on top. */
const WORLD = 0;
const HAND = 1;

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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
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
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const palette = readPalette();
  const abort = new AbortController();

  // ── Renderer, camera, light ──

  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x09090b, 1);
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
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
  controls.maxDistance = 34;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.25;
  controls.target.copy(LOBBY_TARGET);
  controls.autoRotateSpeed = 0.5;
  controls.enabled = false;

  const sky = new HemisphereLight(0xdde7ff, 0x0b0b0f, 0.75);
  const lamp = new SpotLight(0xffffff, 180, 45, 0.62, 0.55, 1.5);
  lamp.position.set(1.5, 15, 3);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.bias = -0.0004;
  const fill = new DirectionalLight(0x9ab6ff, 0.35);
  fill.position.set(-6, 5, -4);
  for (const light of [sky, lamp, fill]) light.layers.enableAll();
  scene.add(sky, lamp, lamp.target, fill);

  const textures = createTextures(palette, renderer.capabilities.getMaxAnisotropy());
  const timeline = createTimeline(still);
  const effects = createEffects(scene, timeline, textures);

  // ── Table ──

  const flat = -Math.PI / 2;
  const darkWood = new MeshStandardMaterial({ color: 0x1f1f23, roughness: 0.6, metalness: 0.2 });
  const tableTop = new Mesh(new CylinderGeometry(TABLE_R, TABLE_R * 0.96, 0.32, 96), darkWood);
  tableTop.position.y = -0.16;
  tableTop.receiveShadow = true;
  const felt = new Mesh(
    new CircleGeometry(FELT_R, 96),
    new MeshStandardMaterial({ map: textures.felt("", SLOT_R / FELT_R), roughness: 0.95 }),
  );
  felt.rotation.x = flat;
  felt.position.y = 0.002;
  felt.receiveShadow = true;
  const rim = new Mesh(
    new TorusGeometry(TABLE_R, 0.26, 24, 128),
    new MeshStandardMaterial({ color: 0x27272a, roughness: 0.35, metalness: 0.35 }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.02;
  rim.castShadow = true;
  rim.receiveShadow = true;
  const glowRing = new Mesh(
    new TorusGeometry(FELT_R - 0.12, 0.022, 8, 160),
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
  const dust = createDust(palette.hues.emerald, textures.speck(), renderer.getPixelRatio());
  scene.add(tableTop, felt, rim, glowRing, pedestal, floor, floorGlow, dust);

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
  let hoveredCard: Card | null = null;
  let hoveredSeat: Seat | null = null;
  let disposed = false;

  const seatOf = (name: string) => seats.find((seat) => seat.name === name);

  // ── Cards ──

  const cardGeometry = new PlaneGeometry(CARD_W, CARD_H);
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
    front.position.z = 0.004;
    back.position.z = -0.004;
    back.rotation.y = Math.PI;
    const group = new Group();
    group.rotation.order = "YXZ";
    group.add(front, back);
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
    card.front.material = layer === HAND ? card.unlit : card.lit;
    card.group.traverse((part) => {
      part.layers.set(layer);
      part.castShadow = layer === WORLD;
    });
  }

  function discard(card: Card) {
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
        group.position.lerpVectors(from.position, to.position, k);
        group.position.y += Math.sin(k * Math.PI) * arc;
        group.quaternion.slerpQuaternions(from.quaternion, to.quaternion, k);
        group.scale.setScalar(from.scale + (to.scale - from.scale) * k);
      },
      ease.outCubic,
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

  async function flip(card: Card, seat: Seat, yaw: number) {
    const move = ++card.move;
    card.flying = false;
    card.faceUp = true;
    const { group } = card;
    group.position.copy(seat.slotAt);
    group.scale.setScalar(TABLE_CARD * seat.size);
    const turn = Math.atan2(Math.sin(yaw - seat.angle), Math.cos(yaw - seat.angle));
    await timeline.tween(0.8, (k) => {
      if (card.move !== move) return;
      const pitch = Math.PI / 2 + (REVEAL_TILT - Math.PI) * k;
      group.rotation.set(pitch, seat.angle + turn * k, 0);
      group.position.y = seat.slotAt.y + Math.sin(k * Math.PI) * 0.9 + REVEAL_LIFT * k;
    });
    if (card.move === move && !disposed) {
      effects.ripple(seat.slotAt, textures.toneOf(card.value, room?.deck ?? []));
    }
  }

  async function land(card: Card, seat: Seat, seconds: number, arc: number, color: string) {
    if (!(await fly(card, slotPose(seat), seconds, arc))) return;
    effects.ripple(seat.slotAt, color);
    // Played into a round that is already face up.
    if (flipped) void flip(card, seat, cameraYaw());
  }

  // ── The viewer's hand ──

  const handGroup = new Group();
  camera.add(handGroup);

  let handScale = HAND_CARD;
  let handLift = 0.25;

  function buildHand() {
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
      if (!card.inHand) continue;
      const { home, group } = card;
      const lifted = card === hoveredCard;
      handPosition.set(
        home.x,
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

    const sprite = (map: ReturnType<typeof textures.avatar>, alphaTest = 0) =>
      new Sprite(
        new SpriteMaterial({ map, transparent: !alphaTest, alphaTest, depthWrite: !!alphaTest }),
      );
    const face = sprite(textures.avatar(person.name, person.avatar), 0.2);
    const label = sprite(textures.label(person.name, person.isAdmin));
    const badge = sprite(textures.badge({ kind: "voted" }, []));
    label.scale.set(2 * size, 0.5 * size, 1);
    // In a full room neighbours overlap a little; a name still shows over them.
    label.material.depthTest = false;
    badge.scale.setScalar(0.5 * size);
    // Offset in the sprite's own plane, not the world's: however the camera
    // is turned, the name sits under the face and the badge on its corner.
    label.center.set(0.5, 0.5 + LABEL_DROP / 0.5);
    badge.center.set(0.5 - BADGE_OFFSET / 0.5, 0.5 - BADGE_OFFSET / 0.5);
    for (const part of [face, label, badge]) part.position.copy(avatarAt);

    face.visible = label.visible = visible;
    badge.visible = false;
    group.add(mat, face, label, badge);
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
      face,
      label,
      badge,
      visible,
      wobble: 0,
      hover: 0,
    };
  }

  function clearSeats() {
    for (const seat of seats) {
      seat.group.removeFromParent();
      seat.group.traverse((part) => {
        // Sprites share one geometry inside three, so only meshes free theirs.
        if (part instanceof Mesh) part.geometry.dispose();
        if (part instanceof Mesh || part instanceof Sprite) part.material.dispose();
      });
    }
    seats = [];
    hoveredSeat = null;
  }

  function retainTableTextures() {
    textures.retainTable(
      new Set([
        felt.material.map,
        ...seats.flatMap(({ face, label }) => [face.material.map, label.material.map]),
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
  }

  /** An empty place says someone hasn't voted; only a vote gets a badge. */
  function updateBadges() {
    for (const seat of seats) {
      const card = played.get(seat.name);
      seat.badge.visible = seat.visible && !!card;
      if (!card) continue;
      const state: Badge = flipped ? { kind: "value", value: card.value } : { kind: "voted" };
      seat.badge.material.map = textures.badge(state, room?.deck ?? []);
    }
  }

  const towardCamera = new Vector3();
  function updateSeats(dt: number, time: number) {
    for (const seat of seats) {
      if (!seat.visible) continue;
      const { index, size } = seat;
      const bob = still ? 0 : Math.sin(time * 1.5 + index * 1.3) * 0.07;
      const target = seat === hoveredSeat ? 1 : 0;
      seat.hover += (target - seat.hover) * (1 - Math.exp(-dt * 12));
      seat.wobble = Math.max(0, seat.wobble - dt * 1.4);
      const wobble = still ? 0 : seat.wobble;
      const bounce = 0.22 * wobble * Math.abs(Math.sin(time * 18));
      seat.face.scale.setScalar(1.25 * size * (1 + 0.14 * seat.hover + bounce));
      seat.face.material.rotation = Math.sin(time * 26) * 0.35 * wobble;
      seat.face.position.y = AVATAR_Y + bob + 0.15 * seat.hover;
      // A touch nearer than the face, so neither is ever drawn behind it.
      towardCamera.copy(camera.position).sub(seat.face.position).setLength(0.05);
      seat.label.position.copy(seat.face.position).add(towardCamera);
      seat.badge.position.copy(seat.label.position);
    }
    // The viewer's empty place pulses until they play.
    const own = seats.find((seat) => seat.isMe && !seat.visible);
    if (own) {
      own.mat.material.opacity =
        played.has(own.name) || still ? 0.75 : 0.45 + 0.55 * Math.sin(time * 3) ** 2;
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
    const prev = room;
    room = next;
    if (prev?.roomId !== next.roomId) {
      felt.material.map = textures.felt(next.roomId, SLOT_R / FELT_R);
    }
    if (prev?.deck !== next.deck || prev.isVoter !== next.isVoter) buildHand();
    if (!prev || prev.roomId !== next.roomId || rosterKey(prev) !== rosterKey(next)) {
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
    updateBadges();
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
    void land(card, seat, 0.6, 1.1, palette.hues.emerald);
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
    void land(card, seat, 0.7, 0.9, palette.hueOf(seat.name));
  }

  async function sweep(card: Card, to = new Vector3(0, 0.05, 0)) {
    const pose = { position: to, quaternion: faceDownQuaternion(0), scale: TABLE_CARD * 0.25 };
    await fly(card, pose, 0.55, 0.5);
    discard(card);
  }

  async function reveal() {
    const run = ++revealRun;
    const stale = () => disposed || run !== revealRun;
    // Let a card still in the air land first, so it doesn't jump to its slot.
    for (let i = 0; i < 30 && [...played.values()].some((card) => card.flying); i++) {
      await sleep(60);
      if (stale()) return;
    }
    flipped = true;
    const yaw = cameraYaw();
    for (const { name: player } of seats) {
      // Looked up each time: the table can rearrange between two cards.
      const card = played.get(player);
      const seat = seatOf(player);
      if (!card || !seat) continue;
      const vote = room?.voters.find(({ name }) => name === player)?.point;
      if (vote != null) setValue(card, vote);
      void flip(card, seat, yaw);
      if (!still) await sleep(150);
      if (stale()) return;
    }
    await sleep(still ? 0 : 650);
    if (stale()) return;
    updateBadges();
    handlers?.onRevealed();
  }

  /** Clears the table without ceremony. */
  function clearRoom() {
    revealRun++;
    flipped = false;
    for (const [name, card] of played) if (name !== room?.me) discard(card);
    played.clear();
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
    const name = me.name || "You";
    if (room) {
      clearRoom();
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
    own.face.material.map = textures.avatar(name, me.avatar);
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

  /** To the viewer's place: their chair as a voter, higher up as a spectator. */
  async function takeSeat(isVoter: boolean, seconds = 0.9) {
    const distance = 14 * pullBack();
    const arrived = await (isVoter
      ? swoop(
          new Vector3(0, 0.7, 0.71).normalize().multiplyScalar(distance),
          new Vector3(0, 0, 0.5),
          seconds,
        )
      : swoop(
          new Vector3(0, 0.86, 0.5).normalize().multiplyScalar(distance * 1.05),
          new Vector3(0, 0, 0),
          seconds,
        ));
    if (arrived) controls.enabled = true;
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
  function pick(event: PointerEvent): Card | Seat | null {
    if (!room) return null;
    const box = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -((event.clientY - box.top) / box.height) * 2 + 1,
    );
    ray.setFromCamera(pointer, camera);
    ray.layers.set(HAND);
    const onHand = ray.intersectObjects(handGroup.children)[0]?.object.parent;
    if (onHand) return hand.find((card) => card.group === onHand) ?? null;
    ray.layers.set(WORLD);
    const own = room && played.get(room.me);
    if (own && ray.intersectObject(own.group).length) return own;
    const shown = seats.filter((seat) => seat.visible);
    const onFace = ray.intersectObjects(
      shown.map((seat) => seat.face),
      false,
    )[0]?.object;
    return shown.find((seat) => seat.face === onFace) ?? null;
  }
  const isCard = (hit: Card | Seat | null): hit is Card => !!hit && "inHand" in hit;

  let pressed: { x: number; y: number } | null = null;
  const listen = { signal: abort.signal };
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      pressed = { x: event.clientX, y: event.clientY };
    },
    listen,
  );
  canvas.addEventListener(
    "pointerup",
    (event) => {
      const start = pressed;
      pressed = null;
      // A drag orbits the table; only a still press is a click.
      if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
      const hit = pick(event);
      if (isCard(hit)) handlers?.onPlay(hit.value);
      else if (hit) handlers?.onPickMember(hit.name);
    },
    listen,
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      const hit = pick(event);
      hoveredCard = isCard(hit) ? hit : null;
      hoveredSeat = isCard(hit) ? null : hit;
      canvas.style.cursor = hit ? "pointer" : "";
    },
    listen,
  );
  canvas.addEventListener(
    "pointerleave",
    () => {
      hoveredCard = null;
      hoveredSeat = null;
    },
    listen,
  );

  /** Lifts a card as if hovered: how keyboard focus shows on the canvas. */
  function highlightCard(value: string | null) {
    hoveredCard = hand.find((card) => card.inHand && card.value === value) ?? null;
  }

  // ── Loop ──

  /** How much further back a portrait screen has to sit to fit the table. */
  function pullBack() {
    return Math.max(1, 1.05 / camera.aspect);
  }

  function resize() {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    const before = pullBack();
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    // Keeps the table clear of the fog from however far back it is seen.
    // Someone already seated keeps their angle and zoom: only the shape changed.
    if (controls.enabled) {
      camera.position
        .sub(controls.target)
        .multiplyScalar(pullBack() / before)
        .add(controls.target);
    }
    fog.near = 20 * pullBack();
    fog.far = 40 * pullBack();
    layoutHand();
  }
  window.addEventListener("resize", resize, listen);
  resize();

  const timer = new Timer();
  renderer.setAnimationLoop((now) => {
    timer.update(now);
    const dt = Math.min(0.05, timer.getDelta());
    const time = timer.getElapsed();
    timeline.advance(dt);
    updateHand(dt);
    updateSeats(dt, time);
    if (!still) {
      dust.rotation.y += dt * 0.02;
      glowRing.material.opacity = 0.45 + 0.25 * Math.sin(time * 1.2);
    }
    controls.update();
    renderer.clear();
    renderer.shadowMap.needsUpdate = true;
    camera.layers.set(WORLD);
    renderer.render(scene, camera);
    renderer.clearDepth();
    camera.layers.set(HAND);
    renderer.render(scene, camera);
    camera.layers.set(WORLD);
  });

  function dispose() {
    disposed = true;
    abort.abort();
    renderer.setAnimationLoop(null);
    controls.dispose();
    clearRoom();
    clearSeats();
    scene.traverse((part) => {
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
    showLobby,
    takeSeat,
    popReaction,
    throwReaction,
  };
}

export type TableScene = ReturnType<typeof createTableScene>;
