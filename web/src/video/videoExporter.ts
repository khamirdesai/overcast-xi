import { renderBroadcastFrame } from "./broadcastTemplates.js";
import { prepareRealWorldBackdrop, syncRealWorldFrame } from "./realWorldMapBackdrop.js";
import type { BroadcastVideoSpec, VideoAspect } from "./videoTypes.js";

export interface ExportVideoResult {
  blob: Blob;
  ext: "mp4" | "webm";
  engine: "WEBCODECS_MP4" | "MEDIARECORDER_WEBM";
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioBuffer(audioBase64: string): Promise<AudioBuffer | null> {
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  const ctx = new AudioCtx();
  try {
    const rawBytes = decodeBase64ToBytes(audioBase64);
    const copy = rawBytes.buffer.slice(
      rawBytes.byteOffset,
      rawBytes.byteOffset + rawBytes.byteLength
    ) as ArrayBuffer;
    return await ctx.decodeAudioData(copy);
  } catch {
    return null;
  } finally {
    void ctx.close().catch(() => {});
  }
}

async function exportViaWebCodecsMp4(
  spec: BroadcastVideoSpec,
  width: number,
  height: number,
  durationSec: number,
  audioBase64: string | null | undefined,
  onProgress?: (pct: number) => void
): Promise<ExportVideoResult> {
  if (typeof VideoEncoder === "undefined") {
    throw new Error("WebCodecs VideoEncoder unavailable");
  }

  const {
    Output,
    Mp4OutputFormat,
    BufferTarget,
    CanvasSource,
    AudioBufferSource,
    QUALITY_HIGH,
    QUALITY_MEDIUM,
  } = await import("mediabunny");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");

  const audioBuffer = audioBase64 ? await decodeAudioBuffer(audioBase64) : null;
  const finalDurationSec = Math.max(
    durationSec,
    audioBuffer ? Math.min(22, Math.ceil(audioBuffer.duration + 0.5)) : durationSec
  );

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });

  const fps = 30;
  const totalFrames = Math.max(1, Math.round(finalDurationSec * fps));
  const frameDur = 1 / fps;

  const videoSource = new CanvasSource(canvas, {
    codec: "avc",
    bitrate: QUALITY_HIGH,
    keyFrameInterval: 2,
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource: InstanceType<typeof AudioBufferSource> | null = null;
  if (audioBuffer && typeof AudioEncoder !== "undefined") {
    try {
      audioSource = new AudioBufferSource({
        codec: "aac",
        bitrate: QUALITY_MEDIUM,
      });
      output.addAudioTrack(audioSource);
    } catch {
      audioSource = null;
    }
  }

  await output.start();

  if (audioSource && audioBuffer) {
    try {
      await audioSource.add(audioBuffer);
      audioSource.close();
    } catch {
      audioSource.close();
    }
  }

  await prepareRealWorldBackdrop(spec, width, height);
  for (let frame = 0; frame < totalFrames; frame += 1) {
    const tSec = frame * frameDur;
    await syncRealWorldFrame(spec, tSec, finalDurationSec, width, height);
    renderBroadcastFrame(ctx, tSec, finalDurationSec, spec, width, height);
    await videoSource.add(tSec, frameDur, { keyFrame: frame % (fps * 2) === 0 });
    if (frame % 6 === 0 || frame === totalFrames - 1) {
      onProgress?.(Math.min(96, Math.round(((frame + 1) / totalFrames) * 94)));
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }

  videoSource.close();
  await output.finalize();
  onProgress?.(100);

  if (!target.buffer) {
    throw new Error("MP4 buffer failed to finalize");
  }
  return {
    blob: new Blob([target.buffer], { type: "video/mp4" }),
    ext: "mp4",
    engine: "WEBCODECS_MP4",
  };
}

async function exportViaMediaRecorder(
  spec: BroadcastVideoSpec,
  width: number,
  height: number,
  durationSec: number,
  audioBase64: string | null | undefined,
  onProgress?: (pct: number) => void
): Promise<ExportVideoResult> {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("Neither WebCodecs nor MediaRecorder is supported in this browser");
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");

  await prepareRealWorldBackdrop(spec, width, height);
  const fps = 30;
  const stream = canvas.captureStream(fps);

  let audioCtx: AudioContext | null = null;
  let audioSrcNode: AudioBufferSourceNode | null = null;
  let recDuration = durationSec;

  if (audioBase64) {
    const buf = await decodeAudioBuffer(audioBase64);
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (buf && AudioCtx) {
      audioCtx = new AudioCtx();
      const dest = audioCtx.createMediaStreamDestination();
      audioSrcNode = audioCtx.createBufferSource();
      audioSrcNode.buffer = buf;
      audioSrcNode.connect(dest);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      recDuration = Math.max(durationSec, Math.min(20, Math.ceil(buf.duration + 0.4)));
    }
  }

  const mimeCandidates = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
  const isMp4 = mimeType.startsWith("video/mp4");

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 3_500_000,
  });

  const finished = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => reject(new Error("MediaRecorder encoding failed"));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start(200);
  if (audioSrcNode) {
    try {
      audioSrcNode.start();
    } catch {
      // Ignore audio autoplay restriction in muted capture
    }
  }

  const t0 = performance.now();
  await new Promise<void>((resolve) => {
    const step = () => {
      const elapsed = (performance.now() - t0) / 1000;
      const clamped = Math.min(recDuration, elapsed);
      renderBroadcastFrame(ctx, clamped, recDuration, spec, width, height);
      onProgress?.(Math.min(96, Math.round((clamped / recDuration) * 95)));
      if (elapsed >= recDuration) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  if (recorder.state !== "inactive") recorder.stop();
  const blob = await finished;
  stream.getTracks().forEach((tr) => tr.stop());
  if (audioCtx) void audioCtx.close().catch(() => {});
  onProgress?.(100);

  return {
    blob,
    ext: isMp4 ? "mp4" : "webm",
    engine: isMp4 ? "WEBCODECS_MP4" : "MEDIARECORDER_WEBM",
  };
}

export async function exportBroadcastVideo(
  spec: BroadcastVideoSpec,
  aspect: VideoAspect,
  durationSec: number,
  audioBase64: string | null | undefined,
  onProgress?: (pct: number) => void
): Promise<ExportVideoResult> {
  const width = aspect === "16:9" ? 1280 : 720;
  const height = aspect === "16:9" ? 720 : 1280;
  onProgress?.(2);
  try {
    return await exportViaWebCodecsMp4(spec, width, height, durationSec, audioBase64, onProgress);
  } catch {
    return exportViaMediaRecorder(spec, width, height, durationSec, audioBase64, onProgress);
  }
}
