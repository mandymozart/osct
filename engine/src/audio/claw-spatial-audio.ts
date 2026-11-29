import { Quaternion, Vector3 } from "three";
import type { ISpatialAudioRenderer, SpatialAudioPoses, SpatialAudioTap } from "./spatial-audio";

export type ClawOutputMode = "speakers" | "headphones";

export interface ClawSpatialAudio {
  readonly createRenderer: (context: AudioContext, tap: SpatialAudioTap) => ISpatialAudioRenderer;
  setWidthMetres(widthMetres: number): void;
  setMode(mode: ClawOutputMode): void;
  setDistance(referenceMetres: number, rolloff: number): void;
}

const fadeSeconds = .05;
const refDistance = .25;
/**
 * The distance model every spatial source renders with (the panners' settings below; #474 reads them for its rings): the
 * inverse law, full level up to 25 cm, rolloff 1 – doubling the distance beyond it costs 6.02 dB (#427's measurement).
 * Only the Claw proof changes them, per controller (`setDistance`).
 */
export const CLAW_DISTANCE_MODEL = { model: "inverse", refDistanceMetres: refDistance, rolloff: 1, fadeSeconds } as const;
const warmups = new WeakMap<AudioContext, Promise<boolean>>();

function hrtfLatency(sampleRate: number): number {
  // The native FFT convolver delays by one analysis block. The HRTF's
  // separate per-ear delays are part of the spatial response.
  const resampledFrames = 256 * sampleRate / 44100;
  return 2 ** Math.floor(Math.log2(resampledFrames)) / sampleRate;
}

function warmHrtf(context: AudioContext): Promise<boolean> {
  let ready = warmups.get(context);
  if (!ready) {
    ready = new Promise<boolean>(resolve => {
      // While the native database loads, the panner copies its mono input
      // to both ears. A silent lateral probe can detect when filtering begins.
      const probe = context.createOscillator();
      probe.frequency.value = 2000;
      const filter = panner(context, "HRTF");
      filter.positionX.value = refDistance;
      const splitter = context.createChannelSplitter(2);
      const invert = context.createGain();
      invert.gain.value = -1;
      const difference = context.createAnalyser();
      difference.fftSize = 128;
      const silent = context.createGain();
      silent.gain.value = 0;
      // Subtract in the audio graph so both ears come from the same frames.
      probe.connect(filter).connect(splitter);
      splitter.connect(invert, 0);
      invert.connect(difference);
      splitter.connect(difference, 1);
      difference.connect(silent).connect(context.destination);
      const buffer = new Float32Array(difference.fftSize);
      const deadline = context.currentTime + 5;
      probe.start();

      const poll = setInterval(() => {
        difference.getFloatTimeDomainData(buffer);
        const filtered = buffer.some(value => Math.abs(value) > .01);
        const timedOut = context.currentTime >= deadline;
        if (!filtered && !timedOut && context.state !== "closed") return;
        clearInterval(poll);
        probe.stop();
        probe.disconnect();
        filter.disconnect();
        splitter.disconnect();
        invert.disconnect();
        difference.disconnect();
        silent.disconnect();
        if (!filtered && timedOut) console.warn("[sound] Claw HRTF did not become ready");
        resolve(filtered);
      }, 20);
    }).catch(error => {
      console.warn("[sound] Claw headphones unavailable", error);
      return false;
    });
    warmups.set(context, ready);
  }
  return ready;
}

function panner(context: AudioContext, mode: PanningModelType): PannerNode {
  const node = context.createPanner();
  node.channelCount = 1;
  node.channelCountMode = "explicit";
  node.panningModel = mode;
  node.distanceModel = "inverse";
  node.refDistance = refDistance;
  node.rolloffFactor = 1;
  return node;
}

/** Controls a host-selected Claw route without replacing its sampler or audio wires. */
export function createClawSpatialAudio({
  widthMetres = 0,
  mode = "speakers",
}: { widthMetres?: number; mode?: ClawOutputMode } = {}): ClawSpatialAudio {
  const renderers = new Set<(change: "width" | "mode" | "distance") => void>();
  let referenceMetres = refDistance;
  let rolloff = 1;
  widthMetres = Number.isFinite(widthMetres) ? Math.max(0, widthMetres) : 0;

  return {
    setWidthMetres(value) {
      if (!Number.isFinite(value)) return;
      const width = Math.max(0, value);
      if (width === widthMetres) return;
      widthMetres = width;
      for (const update of renderers) update("width");
    },
    setMode(value) {
      if (value === mode) return;
      mode = value;
      for (const update of renderers) update("mode");
    },
    setDistance(reference, factor) {
      if (!Number.isFinite(reference) || reference <= 0 || !Number.isFinite(factor) || factor < 0) return;
      referenceMetres = reference;
      rolloff = factor;
      for (const update of renderers) update("distance");
    },
    createRenderer(context, tap) {
      if (tap.channelCount !== 1 && tap.channelCount !== 2) {
        throw new RangeError("Claw spatial audio requires a mono or stereo sampler tap");
      }

      const stereo = tap.channelCount === 2;
      const splitter = stereo ? context.createChannelSplitter(2) : undefined;
      const speakerDelay = context.createDelay();
      const alignmentDelay = hrtfLatency(context.sampleRate);
      speakerDelay.delayTime.value = alignmentDelay;
      const speakerReturn = context.createGain();
      const headphoneReturn = context.createGain();
      const output = context.createGain();
      output.gain.value = 0;

      // An offline context waits for HRTF on its render thread.
      const offline = "startRendering" in context;
      const schedulingLead = offline ? 0 : 256 / context.sampleRate;
      let headphonesReadyAt = offline ? 0 : Infinity;
      let activeMode: ClawOutputMode = offline ? mode : "speakers";
      let fadeStart = context.currentTime;
      let speakerTarget = activeMode === "speakers" ? 1 : 0;
      let speakerStart = speakerTarget;
      speakerReturn.gain.setValueAtTime(speakerStart, fadeStart);
      headphoneReturn.gain.setValueAtTime(1 - speakerStart, fadeStart);
      speakerDelay.connect(speakerReturn).connect(output);
      headphoneReturn.connect(output);

      const emitters = Array.from({ length: tap.channelCount }, (_, channel) => {
        const input = context.createGain();
        input.channelCount = 1;
        input.channelCountMode = "explicit";
        input.channelInterpretation = "discrete";
        input.gain.value = stereo ? .5 : 1;
        const speakers = panner(context, "equalpower");
        const headphones = panner(context, "HRTF");
        input.connect(speakers).connect(speakerDelay);
        input.connect(headphones).connect(headphoneReturn);
        splitter?.connect(input, channel);
        return { input, speakers, headphones };
      });
      function updateDistance() {
        for (const { speakers, headphones } of emitters) {
          for (const node of [speakers, headphones]) {
            node.refDistance = referenceMetres;
            node.rolloffFactor = rolloff;
          }
        }
      }
      updateDistance();
      const inlet = splitter ?? emitters[0].input;
      tap.output.connect(inlet);

      let poses: SpatialAudioPoses | null = null;
      let disposed = false;
      const listenerSpace = new Quaternion();
      const sourceRotation = new Quaternion();
      const centre = new Vector3();
      const halfWidth = new Vector3();
      const position = new Vector3();

      function placeEmitters() {
        if (!poses) return;
        const { source, listener } = poses;
        // Use camera-relative coordinates without modifying the shared AudioListener.
        listenerSpace.fromArray(listener.orientation).invert();
        centre.fromArray(source.positionMetres).sub(position.fromArray(listener.positionMetres)).applyQuaternion(listenerSpace);
        sourceRotation.fromArray(source.orientation);
        halfWidth.set(stereo ? widthMetres / 2 : 0, 0, 0).applyQuaternion(sourceRotation).applyQuaternion(listenerSpace);
        emitters.forEach(({ speakers, headphones }, channel) => {
          position.copy(centre).addScaledVector(halfWidth, channel === 0 ? -1 : 1);
          for (const node of [speakers, headphones]) {
            node.positionX.value = position.x;
            node.positionY.value = position.y;
            node.positionZ.value = position.z;
          }
        });
      }

      function switchMode() {
        if (!Number.isFinite(headphonesReadyAt) || activeMode === mode) return;
        activeMode = mode;
        const startTime = Math.max(context.currentTime + schedulingLead, headphonesReadyAt);
        const progress = Math.max(0, Math.min(1, (startTime - fadeStart) / fadeSeconds));
        speakerStart += progress * (speakerTarget - speakerStart);
        speakerTarget = mode === "speakers" ? 1 : 0;
        fadeStart = startTime;
        for (const [param, start, target] of [
          [speakerReturn.gain, speakerStart, speakerTarget],
          [headphoneReturn.gain, 1 - speakerStart, 1 - speakerTarget],
        ] as const) {
          param.cancelAndHoldAtTime(startTime);
          // Anchor a new ramp even when there was no future automation to hold.
          param.setValueAtTime(start, startTime);
          param.linearRampToValueAtTime(target, startTime + fadeSeconds);
        }
      }

      const update = (change: "width" | "mode" | "distance") => {
        if (change === "width") placeEmitters();
        else if (change === "mode") switchMode();
        else updateDistance();
      };
      renderers.add(update);
      if (!offline) void warmHrtf(context).then(ready => {
        if (disposed || !ready) return;
        // The live panners need fresh input to fill their convolution and ear delays.
        headphonesReadyAt = context.currentTime + alignmentDelay + .01;
        switchMode();
      });

      return {
        output,
        updatePoses(next) {
          if (disposed) return;
          const available = poses !== null;
          poses = next;
          placeEmitters();
          if (available !== (next !== null)) output.gain.value = next ? 1 : 0;
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          renderers.delete(update);
          tap.output.disconnect(inlet);
          splitter?.disconnect();
          for (const { input, speakers, headphones } of emitters) {
            input.disconnect();
            speakers.disconnect();
            headphones.disconnect();
          }
          speakerDelay.disconnect();
          speakerReturn.disconnect();
          headphoneReturn.disconnect();
          output.disconnect();
        },
      };
    },
  };
}
