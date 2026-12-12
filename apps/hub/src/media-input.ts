import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const formats = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,ogg,mp3,wav,flac,aac";
const maximumSeconds = 180;
const options = {
  timeout: 15000,
  killSignal: "SIGKILL" as const,
  maxBuffer: 10 * 1024 * 1024,
  encoding: "buffer" as const,
};
const input = (path: string) => [
  "-v",
  "error",
  "-max_alloc",
  "67108864",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  formats,
  "-threads",
  "1",
  "-i",
  path,
];

// Only decode the private Hub copy. Reject playlists and remote protocols.
// Preview failure leaves the original staged file available for tools.
export async function mediaInput(
  path: string,
  name: string,
  images: boolean,
  audio: boolean,
  stage: (name: string, bytes: Buffer) => Promise<string>,
) {
  const inputs: { type: "localImage" | "localAudio"; path: string }[] = [];
  const notes: string[] = [];
  if (
    (!images && !audio) ||
    !/\.(mp4|m4v|mov|webm|mkv|avi|mp3|m4a|wav|aac|ogg|opus|flac)$/i.test(name)
  )
    return { inputs, notes };
  let probe: {
    format?: { duration?: string };
    streams?: { codec_type: string; disposition?: { attached_pic?: number } }[];
  };
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        ...input(path),
        "-show_entries",
        "format=duration:stream=codec_type:stream_disposition=attached_pic",
        "-of",
        "json",
      ],
      { ...options, timeout: 5000, maxBuffer: 65536 },
    );
    probe = JSON.parse(stdout.toString());
  } catch {
    return { inputs, notes: ["Доступен исходный файл, предпросмотр не создан."] };
  }
  const duration = Number(probe.format?.duration);
  const seconds =
    Number.isFinite(duration) && duration > 0 ? Math.min(duration, maximumSeconds) : maximumSeconds;
  const preview = async (args: string[]) => {
    const { stdout } = await run(
      "ffmpeg",
      [
        "-nostdin",
        "-filter_threads",
        "1",
        ...input(path),
        "-t",
        String(maximumSeconds),
        ...args,
        "-threads",
        "1",
        "pipe:1",
      ],
      options,
    );
    return stdout.length ? stdout : null;
  };
  if (
    images &&
    probe.streams?.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic)
  ) {
    const step = Number.isFinite(duration) && duration > 0 ? Math.max(seconds / 6, 0.04) : 1;
    const filter = [
      "fps=fps=1/" + step.toFixed(4) + ":start_time=0:round=up",
      "scale=720:680:force_original_aspect_ratio=decrease",
      "pad=720:680:(ow-iw)/2:(oh-ih)/2",
      "setsar=1",
      "tile=2x3",
    ].join(",");
    const sheet = await preview([
      "-map",
      "0:V:0",
      "-an",
      "-vf",
      filter,
      "-frames:v",
      "1",
      "-q:v",
      "3",
      "-c:v",
      "mjpeg",
      "-f",
      "image2pipe",
    ]).catch(() => null);
    if (sheet) {
      inputs.push({ type: "localImage", path: await stage("frames.jpg", sheet) });
      notes.push(
        "До 6 кадров по строкам слева направо, шаг около " +
          step.toFixed(2) +
          " с от начала. Для точного момента открой оригинал.",
      );
    } else notes.push("Для просмотра видео открой оригинал.");
  }
  if (audio && probe.streams?.some((s) => s.codec_type === "audio")) {
    const wav = await preview([
      "-map",
      "0:a:0",
      "-vn",
      "-ac",
      "1",
      "-ar",
      "24000",
      "-map_metadata",
      "-1",
      "-bitexact",
      "-c:a",
      "pcm_s16le",
      "-f",
      "wav",
    ]).catch(() => null);
    if (wav) {
      // A pipe has no seekable header. Write the actual PCM chunk lengths.
      const data = wav.indexOf("data", 12);
      if (data >= 0 && data + 8 <= wav.length) {
        wav.writeUInt32LE(wav.length - 8, 4);
        wav.writeUInt32LE(wav.length - data - 8, data + 4);
        inputs.push({ type: "localAudio", path: await stage("sound.wav", wav) });
        notes.push("Звук с начала записи, до " + maximumSeconds + " с.");
      }
    } else notes.push("Для анализа звука открой оригинал.");
  }
  return { inputs, notes };
}
