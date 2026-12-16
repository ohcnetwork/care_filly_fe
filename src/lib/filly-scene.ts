/**
 * Pieces of Filly's vanilla three.js scene shared by the scribe avatar
 * (FillyAvatar) and the global Filly.
 */
/** Size (px) of the floating Filly, for both the scribe and the global one. */
export const FLOATING_FILLY_PX = 88;

// Several avatars mount at once. Safari resolves a second `import()` of a
// module that is still evaluating (these chunks use top-level await) too early,
// surfacing as "Cannot access 'X' before initialization". Share one import.
let avatarLibsPromise: ReturnType<typeof importAvatarLibs> | null = null;

function importAvatarLibs() {
  return Promise.all([
    import("@ohcnetwork/care-filly-character"),
    import("three"),
    import("three/examples/jsm/environments/RoomEnvironment.js"),
  ]);
}

export function loadAvatarLibs() {
  avatarLibsPromise ??= importAvatarLibs().catch((err) => {
    avatarLibsPromise = null;
    throw err;
  });
  return avatarLibsPromise;
}

type AvatarLibs = Awaited<ReturnType<typeof importAvatarLibs>>;

/** The package's camera, widened to fit the hat when Filly wears one. */
export function createFillyCamera(
  mascot: AvatarLibs[0],
  THREE: AvatarLibs[1],
  hat: "santa" | undefined,
) {
  const hatCamera = hat ? mascot.SANTA_HAT_CAMERA : undefined;
  const camera = new THREE.PerspectiveCamera(
    hatCamera?.fov ?? mascot.CAMERA_FOV,
    1,
    0.1,
    50,
  );
  camera.position.set(...mascot.CAMERA_POSITION);
  camera.lookAt(...(hatCamera?.target ?? mascot.CAMERA_TARGET));
  return camera;
}

/** Mirrors the light rig baked into the package's own `<FillyScene>` (see
 *  `src/react/FillyScene.tsx` there) so the vanilla render matches it. */
export function addLights(
  THREE: typeof import("three"),
  scene: import("three").Scene,
) {
  scene.add(new THREE.HemisphereLight("#fffdf3", "#b0cba0", 0.9));
  const key = new THREE.DirectionalLight("#fffdf5", 2.2);
  key.position.set(-3.5, 5, 8);
  scene.add(key);
  const fillA = new THREE.DirectionalLight("#e7f1e7", 0.45);
  fillA.position.set(3, 1, 4);
  scene.add(fillA);
  const fillB = new THREE.DirectionalLight("#e3f4cf", 0.4);
  fillB.position.set(-1, -2, 5);
  scene.add(fillB);
  const rim = new THREE.DirectionalLight("#f8ffe8", 0.65);
  rim.position.set(0, 3, -4);
  scene.add(rim);
}
