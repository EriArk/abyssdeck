import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const formats = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,ogg,mp3,wav,flac,aac";
const maximumSeconds = 180;
const maximumFrames = 6;
const sampleRate = 24000;
const options = {
  timeout: 15000,
  killSignal: "SIGKILL" as const,
  maxBuffer: 10 * 1024 * 1024,
  encoding: "buffer" as const,
};
const input = (path: string) => [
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

type Stream = {
  codec_type: string;
  start_time?: string;
  duration?: string;
  nb_frames?: string;
  width?: number;
  height?: number;
  display_aspect_ratio?: string;
  channels?: number;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number; timed_thumbnails?: number };
};
type Probe = { format?: { start_time?: string; duration?: string }; streams?: Stream[] };

// Print only our own marker and the filter's PTS to stderr. Keep decoder logs,
// container tags and filenames out of the channel used for public timestamps.
function mark(key: "source" | "sample" | "sound", when?: string) {
  const filter = key === "sound" ? "ametadata" : "metadata";
  const enable = when ? `:enable='${when}'` : "";
  return [
    `${filter}=mode=delete${enable}`,
    `${filter}=mode=add:key=${key}:value=1${enable}`,
    `${filter}=mode=print:key=${key}:file='pipe\\:2'${enable}`,
  ];
}

async function preview(path: string, args: string[], deadline: number) {
  const { stdout, stderr } = await run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "quiet",
      "-filter_threads",
      "1",
      "-t",
      String(maximumSeconds),
      ...input(path),
      "-t",
      String(maximumSeconds),
      ...args,
      "-threads",
      "1",
      "pipe:1",
    ],
    { ...options, timeout: Math.max(1, Math.floor(deadline - performance.now())) },
  );
  let decoded = 0;
  const times: number[] = [];
  const markers = /^frame:(\d+)\s+pts:\S+\s+pts_time:(\S+)\r?\n(source|sample|sound)=1$/gm;
  for (const match of stderr.toString().matchAll(markers)) {
    if (match[3] === "source") decoded = Number(match[1]) + 1;
    else times.push(Number(match[2]));
  }
  return { bytes: stdout, decoded, times };
}

function timestamp(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const whole = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  const fraction = String(ms % 1000)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return `${Math.floor(ms / 60000)}:${whole}${fraction ? `,${fraction}` : ""}`;
}

function layout(video: Stream, count: number) {
  const [width, height] = video.display_aspect_ratio?.split(":").map(Number) ?? [];
  const aspect = width && height ? width / height : (video.width || 1) / (video.height || 1);
  const rotated = video.side_data_list?.some((data) => Math.abs(data.rotation ?? 0) === 90);
  const portrait = rotated ? aspect > 1 : aspect < 1;
  const panoramic = aspect > 3 || aspect < 1 / 3;
  const across = count <= 3 || panoramic ? 1 : 2;
  const down = Math.ceil(count / across);
  const gap = 4;
  // Fit the display aspect ratio *after* auto-rotation, including non-square
  // pixels. Stay inside the previous 1440 × 2040 budget in either orientation.
  const w = Math.floor((1440 - gap * (across - 1)) / (2 * across));
  const h = Math.floor((2040 - gap * (down - 1)) / (2 * down));
  const x = portrait ? h : w;
  const y = portrait ? w : h;
  return [
    `scale=w='max(2,2*round(min(${x},${y}*dar)))':h='max(2,2*round(min(${y},${x}/dar)))'`,
    "setsar=1",
    `tile=${portrait ? down : across}x${portrait ? across : down}:padding=${gap}`,
  ];
}

function byFrame(frames: number) {
  // Spread samples over real frames including the endpoints, even at variable
  // frame rates. Unlike fps, select cannot pad a short clip with duplicates.
  if (frames <= maximumFrames) return "1";
  return `gte(n,round(selected_n*${frames - 1}/${maximumFrames - 1}))`;
}

async function sheet(path: string, video: Stream, format: Probe["format"]) {
  const offset = Math.max(0, Number(video.start_time) - Number(format?.start_time)) || 0;
  const duration = Number(video.duration) || Number(format?.duration) - offset;
  // For a capture with no duration, let the first pass observe the bounded
  // window instead of spending all six slots in the first few seconds.
  const availableSeconds = Math.max(0, maximumSeconds - offset);
  const seconds = duration > 0 ? Math.min(duration, availableSeconds) : availableSeconds;
  const frames = Number(video.nb_frames);
  const knownCount =
    Number.isSafeInteger(frames) && frames > 0 && duration > 0 && duration <= availableSeconds;
  const count = knownCount ? Math.min(maximumFrames, frames) : maximumFrames;
  const step = seconds / maximumFrames;
  const deadline = performance.now() + options.timeout;
  const render = (cells: number, select: string, retry = false) => {
    const filter = [
      `trim=start=0:end=${maximumSeconds}`,
      // Bound diagnostics while tracking a lower bound on the decoded count.
      // Exact for short clips, then one marker every 12 frames up to 180 s at 120 fps.
      ...(retry ? [] : mark("source", `lt(n,120)+lt(n,${maximumSeconds * 120})*not(mod(n,12))`)),
      `select='${select}'`,
      `trim=end_frame=${cells}`,
      ...mark("sample"),
      ...layout(video, cells),
    ].join(",");
    return preview(
      path,
      [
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
      ],
      deadline,
    );
  };
  const select = knownCount
    ? byFrame(frames)
    : `eq(n,0)+gte(t-start_t+0.000001,selected_n*${step.toFixed(9)})`;
  const first = await render(count, select);
  // A missing or overstated duration can leave only one sample of a short
  // recording. Refit to observed frames once, within the same video timeout.
  const decoded = first.decoded;
  if (decoded && first.times.length < count && performance.now() < deadline) {
    const retry = await render(Math.min(decoded, maximumFrames), byFrame(decoded), true).catch(
      () => null,
    );
    if (retry?.bytes.length && retry.times.length >= first.times.length) return retry;
  }
  return first;
}

function frameNote(times: number[]) {
  const count = times.length;
  if (!count || count > maximumFrames) {
    return `До ${maximumFrames} кадров по строкам слева направо. Время уточни в оригинале.`;
  }
  const order =
    count === 1 ? "1 кадр" : `${count} ${count < 5 ? "кадра" : "кадров"} по строкам слева направо`;
  const known = times.every((time) => Number.isFinite(time) && time >= 0 && time < maximumSeconds);
  const positions = known ? ` — ${times.map(timestamp).join(" · ")} от начала` : "";
  return `${order}${positions}. Для других моментов открой оригинал.`;
}

async function decodeSound(path: string, deadline: number, left = false) {
  const { bytes, times } = await preview(
    path,
    [
      "-map",
      "0:a:0",
      "-vn",
      "-af",
      [
        `atrim=start=0:end=${maximumSeconds}`,
        ...(left ? ["pan=mono|c0=c0"] : []),
        `aresample=${sampleRate}`,
        ...mark("sound", "eq(n,0)"),
      ].join(","),
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-map_metadata",
      "-1",
      "-bitexact",
      "-c:a",
      "pcm_s16le",
      "-f",
      "wav",
    ],
    deadline,
  );
  // A pipe has no seekable header. Use exactly the decoded mono samples
  // for both the RIFF lengths and the duration, never container metadata.
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 16) !== "WAVEfmt ")
    return null;
  const data = bytes.indexOf("data", 36);
  if (data < 0) return null;
  const pcm = bytes.subarray(data + 8);
  const seconds = pcm.length / (2 * sampleRate);
  if (!pcm.length || pcm.length % 2 || seconds > maximumSeconds) return null;
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.writeUInt32LE(pcm.length, data + 4);
  return {
    bytes,
    seconds,
    start: times[0],
    silent: pcm.every((byte) => byte === 0),
    channel: left ? "левый канал" : "моно",
  };
}

async function sound(path: string, channels?: number) {
  const deadline = performance.now() + options.timeout;
  const mono = await decodeSound(path, deadline);
  if (!mono) return null;
  // Opposite-polarity stereo can cancel out completely. Only check a separate
  // channel on digital silence and never extend the audio timeout to do it.
  let result = mono;
  if (mono.silent && channels === 2 && performance.now() < deadline) {
    const left = await decodeSound(path, deadline, true).catch(() => null);
    if (left && !left.silent && left.seconds === mono.seconds) result = left;
  }
  const { bytes, seconds, start, silent, channel } = result;
  const from =
    start !== undefined && start >= 0 && start < maximumSeconds ? ` с ${timestamp(start)}` : "";
  const duration =
    seconds < 0.001
      ? "меньше 1 мс"
      : `${seconds.toLocaleString("ru-RU", { maximumFractionDigits: 3 })} с`;
  const silence = silent ? " В переданном фрагменте тишина." : "";
  return { bytes, note: `Звук${from}. Длительность — ${duration} (${channel}).${silence}` };
}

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
  let probe: Probe;
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        "-v",
        "error",
        ...input(path),
        "-show_entries",
        [
          "format=duration,start_time",
          "stream=codec_type,start_time,duration,nb_frames,width,height,display_aspect_ratio,channels",
          "stream_disposition=attached_pic,timed_thumbnails",
          "stream_side_data=rotation",
        ].join(":"),
        "-of",
        "json",
      ],
      { ...options, timeout: 5000, maxBuffer: 65536 },
    );
    probe = JSON.parse(stdout.toString());
  } catch {
    return { inputs, notes: ["Доступен исходный файл, предпросмотр не создан."] };
  }
  const video = probe.streams?.find(
    (s) =>
      s.codec_type === "video" && !s.disposition?.attached_pic && !s.disposition?.timed_thumbnails,
  );
  if (images && video) {
    const result = await sheet(path, video, probe.format).catch(() => null);
    if (
      result &&
      result.bytes.length > 4 &&
      result.bytes.readUInt16BE(0) === 0xffd8 &&
      result.bytes.readUInt16BE(result.bytes.length - 2) === 0xffd9
    ) {
      inputs.push({ type: "localImage", path: await stage("frames.jpg", result.bytes) });
      notes.push(frameNote(result.times));
    } else notes.push("Для просмотра видео открой оригинал.");
  }
  const track = probe.streams?.find((s) => s.codec_type === "audio");
  if (audio && track) {
    const result = await sound(path, track.channels).catch(() => null);
    if (result) {
      inputs.push({ type: "localAudio", path: await stage("sound.wav", result.bytes) });
      notes.push(result.note);
    } else notes.push("Для анализа звука открой оригинал.");
  } else if (audio && video) notes.push("В файле нет звуковой дорожки.");
  if (inputs.length && Number(probe.format?.duration) > maximumSeconds) {
    notes.push("Предпросмотр ограничен первыми тремя минутами записи.");
  }
  return { inputs, notes };
}
