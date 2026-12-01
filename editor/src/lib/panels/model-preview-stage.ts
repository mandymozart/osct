import {
  Box3, DataTexture, DirectionalLight, Group, HemisphereLight, LinearFilter, Mesh, MeshBasicMaterial,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, Vector3, WebGLRenderer, ACESFilmicToneMapping,
} from "three";
import type { Object3D } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const POSTER_SIZE = 256;
const AZIMUTH = 37 * Math.PI / 180;
const ELEVATION = 17 * Math.PI / 180;
const radiansPerSecond = 4 * Math.PI / 180;
const UP = new Vector3(0, 1, 0);

export interface PreviewView {
  position: Vector3;
  aspect: number;
}

/** All-turn framing uses a sphere in normalized scene units, independent of the authored pivot or scale. */
export function previewPose(aspect: number) {
  const halfFov = 18 * Math.PI / 180;
  const halfHorizontal = Math.atan(Math.tan(halfFov) * aspect);
  const distance = 1.16 / Math.sin(Math.min(halfFov, halfHorizontal));
  return new Vector3(
    distance * Math.cos(ELEVATION) * Math.sin(AZIMUTH),
    distance * Math.sin(ELEVATION),
    distance * Math.cos(ELEVATION) * Math.cos(AZIMUTH),
  );
}

function stageBackdrop(groundY: number, footprint: Vector3) {
  const ground = new Mesh(new PlaneGeometry(120, 120), new MeshBasicMaterial({ color: 0xc5c6c4 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = groundY;
  const edge = 64;
  const pixels = new Uint8Array(edge * edge * 4);
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      const radius = Math.hypot((x + .5) * 2 / edge - 1, (y + .5) * 2 / edge - 1);
      pixels[(y * edge + x) * 4 + 3] = 110 * Math.max(0, 1 - radius * radius) ** 3;
    }
  }
  const texture = new DataTexture(pixels, edge, edge);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  const shadow = new Mesh(
    new PlaneGeometry(Math.max(.36, footprint.x * 1.65), Math.max(.36, footprint.z * 1.65)),
    new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = ground.rotation.x;
  shadow.position.y = groundY + .002;
  return {
    ground, shadow,
    dispose() {
      texture.dispose();
      ground.geometry.dispose();
      ground.material.dispose();
      shadow.geometry.dispose();
      shadow.material.dispose();
    },
  };
}

export function createModelStage(model: Object3D, canvas: HTMLCanvasElement, manual?: () => void, saved?: PreviewView) {
  const bounds = new Box3().setFromObject(model, true);
  const size = bounds.getSize(new Vector3());
  const radius = size.length() / 2;
  if (!Number.isFinite(radius) || radius <= 0) throw new Error("Model has no visible geometry");

  canvas.dataset.libraryPreview = manual ? "viewer" : "poster";
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: !manual });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setClearColor(0xd0d1cf);
  const scene = new Scene();
  const center = new Group();
  const scaled = new Group();
  center.position.copy(bounds.getCenter(new Vector3()).negate());
  center.add(model);
  scaled.scale.setScalar(1 / radius);
  scaled.add(center);
  const backdrop = stageBackdrop(-size.y / (2 * radius), size.divideScalar(radius));
  scene.add(scaled, backdrop.ground, backdrop.shadow);
  scene.add(new HemisphereLight(0xffffff, 0xbbab9e, 1.7));
  const key = new DirectionalLight(0xfff2e1, 2.2);
  key.position.set(4, 6, 3);
  const fill = new DirectionalLight(0xe4edff, 1.25);
  fill.position.set(-4, 2, -1);
  scene.add(key, fill);

  const camera = new PerspectiveCamera(36, 1, .025, 160);
  const render = () => renderer.render(scene, camera);
  const controls = manual ? new OrbitControls(camera, canvas) : null;
  if (controls && manual) {
    controls.enablePan = false;
    controls.minDistance = 1.1;
    controls.maxDistance = 18;
    controls.maxPolarAngle = Math.PI * .53;
    controls.addEventListener("start", manual);
  }

  const room = new RoomEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  let environment: ReturnType<PMREMGenerator["fromScene"]> | undefined;
  try {
    environment = pmrem.fromScene(room);
    scene.environment = environment.texture;
    scene.environmentIntensity = .65;
  } catch (error) {
    controls?.dispose();
    backdrop.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    throw error;
  } finally {
    room.dispose();
    pmrem.dispose();
  }

  const reset = () => {
    camera.position.copy(previewPose(camera.aspect));
    camera.lookAt(0, 0, 0);
    controls?.update();
    render();
  };
  const onChange = () => render();
  controls?.addEventListener("change", onChange);

  return {
    size(width: number, height: number) {
      if (!width || !height) return;
      const first = camera.position.lengthSq() === 0;
      const previousFit = previewPose(camera.aspect).length();
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      if (first && saved) {
        camera.position.copy(saved.position).multiplyScalar(previewPose(camera.aspect).length() / previewPose(saved.aspect).length());
        camera.lookAt(0, 0, 0);
        render();
      } else if (first) reset();
      else {
        camera.position.multiplyScalar(previewPose(camera.aspect).length() / previousFit);
        render();
      }
    },
    orbit(seconds: number) {
      camera.position.applyAxisAngle(UP, radiansPerSecond * seconds);
      camera.lookAt(0, 0, 0);
      render();
    },
    view: () => ({ position: camera.position.clone(), aspect: camera.aspect }),
    reset,
    dispose() {
      controls?.dispose();
      center.remove(model);
      backdrop.dispose();
      environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
