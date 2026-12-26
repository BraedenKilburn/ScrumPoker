import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  Euler,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RingGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Scene,
  type Texture,
} from "three";
import type { Textures } from "./textures";

export const rand = (min: number, max: number) => min + Math.random() * (max - min);

export const ease = {
  linear: (t: number) => t,
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};

/**
 * Time-based motion driven by the render loop: tweens that run once, and
 * updaters that run each frame until they return false. With `still`
 * (reduced motion) a tween lands on its end state on the next frame.
 */
export function createTimeline(still: boolean, wake: () => void) {
  type Tween = { elapsed: number; step: (k: number) => void; seconds: number; done: () => void };
  const tweens = new Set<Tween>();
  const updaters = new Set<(dt: number) => boolean>();

  function tween(seconds: number, fn: (k: number) => void, curve = ease.inOutCubic) {
    return new Promise<void>((done) => {
      wake();
      tweens.add({ elapsed: 0, seconds: still ? 0 : seconds, step: (k) => fn(curve(k)), done });
    });
  }

  function advance(dt: number) {
    for (const item of tweens) {
      item.elapsed += dt;
      const k = still || item.elapsed >= item.seconds ? 1 : item.elapsed / item.seconds;
      item.step(k);
      if (k === 1) {
        tweens.delete(item);
        item.done();
      }
    }
    for (const update of updaters) if (!update(dt)) updaters.delete(update);
  }

  return {
    advance,
    tween,
    get active() {
      return tweens.size + updaters.size > 0;
    },
    setStill(value: boolean) {
      still = value;
      wake();
    },
    eachFrame(update: (dt: number) => boolean) {
      wake();
      updaters.add(update);
    },
  };
}

export type Timeline = ReturnType<typeof createTimeline>;

/** The one-off flourishes: each adds itself to the scene and cleans up after. */
export function createEffects(scene: Scene, timeline: Timeline, textures: Textures) {
  function emojiSprite(emoji: string) {
    const material = new SpriteMaterial({
      map: textures.emoji(emoji),
      transparent: true,
      depthWrite: false,
    });
    return new Sprite(material);
  }

  /** The ring a card sends out as it lands. */
  function ripple(at: Vector3, color: string) {
    const ring = new Mesh(
      new RingGeometry(0.42, 0.5, 48),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(at.x, 0.014, at.z);
    scene.add(ring);
    void timeline
      .tween(
        0.65,
        (k) => {
          ring.scale.setScalar(1 + k * 1.7);
          ring.material.opacity = 0.85 * (1 - k);
        },
        ease.outCubic,
      )
      .then(() => {
        scene.remove(ring);
        ring.geometry.dispose();
        ring.material.dispose();
      });
  }

  /** Small copies of the emoji scattering from where it hit. */
  function burst(emoji: string, at: Vector3) {
    for (let i = 0; i < 7; i++) {
      const sprite = emojiSprite(emoji);
      sprite.position.copy(at);
      sprite.scale.setScalar(0.3);
      scene.add(sprite);
      const velocity = new Vector3(rand(-1, 1), rand(0.6, 1.8), rand(-1, 1)).multiplyScalar(2.2);
      let life = 0;
      timeline.eachFrame((dt) => {
        life += dt;
        velocity.y -= 6 * dt;
        sprite.position.addScaledVector(velocity, dt);
        sprite.material.opacity = Math.max(0, 1 - life / 0.9);
        if (life <= 0.9) return true;
        scene.remove(sprite);
        sprite.material.dispose();
        return false;
      });
    }
  }

  /** Holds an emoji up in front of a face, then lets it drift off. */
  function pop(emoji: string, at: Vector3, still: boolean) {
    const LIFETIME = 1.8;
    const sprite = emojiSprite(emoji);
    sprite.renderOrder = 5;
    // It shares the face's spot, so depth can't put it in front.
    sprite.material.depthTest = false;
    sprite.position.copy(at);
    sprite.scale.setScalar(still ? 1 : 0.01);
    scene.add(sprite);
    let life = 0;
    timeline.eachFrame((dt) => {
      life += dt;
      const fade = Math.max(0, (life - 1.2) / (LIFETIME - 1.2));
      if (!still) {
        const grown = Math.min(1, life / 0.35);
        // Overshoots, then settles at full size.
        sprite.scale.setScalar(Math.max(0.01, grown + 0.35 * Math.sin(grown * Math.PI)));
        sprite.position.y = at.y + fade * 0.6;
      }
      sprite.material.opacity = Math.max(0, 1 - fade);
      if (life < LIFETIME) return true;
      scene.remove(sprite);
      sprite.material.dispose();
      return false;
    });
  }

  /** Lobs an emoji; `to` is re-read each frame, since the camera can move. */
  async function lob(emoji: string, from: Vector3, to: () => Vector3) {
    const sprite = emojiSprite(emoji);
    sprite.renderOrder = 5;
    scene.add(sprite);
    const height = 1.2 + from.distanceTo(to()) * 0.12;
    const spin = (Math.random() < 0.5 ? -1 : 1) * rand(4, 8);
    await timeline.tween(
      0.85,
      (k) => {
        sprite.position.lerpVectors(from, to(), k);
        sprite.position.y += Math.sin(k * Math.PI) * height;
        sprite.material.rotation = k * spin;
        sprite.scale.setScalar(0.55 + 0.35 * Math.sin(k * Math.PI));
      },
      ease.linear,
    );
    scene.remove(sprite);
    sprite.material.dispose();
  }

  /** @param tableRadius where pieces settle on the felt rather than the floor */
  function confetti(colors: string[], tableRadius: number, floorY: number) {
    const count = 220;
    const geometry = new PlaneGeometry(0.09, 0.16);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const mesh = new InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    const swatches = colors.map((color) => new Color(color));
    const pieces = Array.from({ length: count }, (_, i) => {
      const angle = rand(0, Math.PI * 2);
      const speed = rand(1.5, 4.5);
      mesh.setColorAt(i, swatches[i % swatches.length]);
      return {
        position: new Vector3(rand(-0.3, 0.3), 0.3, rand(-0.3, 0.3)),
        velocity: new Vector3(Math.cos(angle) * speed, rand(6, 11), Math.sin(angle) * speed),
        rotation: new Euler(rand(0, 6), rand(0, 6), 0),
        spinX: rand(-6, 6),
        spinY: rand(-6, 6),
        resting: false,
      };
    });
    scene.add(mesh);

    const pose = new Object3D();
    let life = 0;
    timeline.eachFrame((dt) => {
      life += dt;
      pieces.forEach((piece, i) => {
        const { position, velocity, rotation } = piece;
        if (!piece.resting) {
          velocity.y -= 9 * dt;
          velocity.multiplyScalar(1 - dt * 0.7);
          position.addScaledVector(velocity, dt);
          rotation.x += piece.spinX * dt;
          rotation.y += piece.spinY * dt;
          const overTable = Math.hypot(position.x, position.z) < tableRadius;
          const ground = velocity.y < 0 && overTable && position.y > -0.3 ? 0.025 : floorY;
          if (position.y < ground) {
            position.y = ground;
            piece.resting = true;
            rotation.set(-Math.PI / 2, 0, rand(0, 6));
          }
        }
        pose.position.copy(position);
        pose.rotation.copy(rotation);
        pose.scale.setScalar(life > 4 ? Math.max(0.001, 5 - life) : 1);
        pose.updateMatrix();
        mesh.setMatrixAt(i, pose.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (life <= 5.1) return true;
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      mesh.dispose();
      return false;
    });
  }

  return { burst, confetti, lob, pop, ripple };
}

/** How wide a speck is on screen, before the pixel ratio. */
export const DUST_SIZE = 4;
/** After the floor and before the rest, so no speck shows in front of the table. */
const DUST_ORDER = -1;
export const FLOOR_ORDER = DUST_ORDER - 1;

/** Specks drifting around the room. */
export function createDust(color: string, speck: Texture, pixelRatio: number) {
  const count = 420;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const radius = rand(8, 22);
    const angle = rand(0, Math.PI * 2);
    positions.set([Math.cos(angle) * radius, rand(-1.5, 10), Math.sin(angle) * radius], i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  const dust = new Points(
    geometry,
    new PointsMaterial({
      color,
      map: speck,
      // A fixed size on screen: scaled by distance, a speck drifting past
      // the camera swells into a blob.
      size: DUST_SIZE * pixelRatio,
      sizeAttenuation: false,
      // Drawn with the solid objects, which come first, but still see-through:
      // CustomBlending's defaults are the usual alpha blend.
      blending: CustomBlending,
      opacity: 0.6,
      depthWrite: false,
    }),
  );
  dust.renderOrder = DUST_ORDER;
  return dust;
}
