import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { mediaInput } from "../apps/hub/src/media-input.ts";

const run = promisify(execFile);
const sharp = createRequire(new URL("../apps/hub/package.json", import.meta.url))("sharp");
const mediaTest = process.platform === "win32" ? test.skip : test;
const source = (filter) => ["-f", "lavfi", "-i", filter];

async function fixture(t, name, args, streamed = false) {
  const root = await mkdtemp(join(tmpdir(), "abyssdeck-media-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "private-copy.bin");
  const output = join(root, name);
  const { stdout } = await run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-filter_threads",
      "1",
      ...args,
      "-threads",
      "1",
      streamed ? "pipe:1" : output,
    ],
    { encoding: "buffer", timeout: 15000 },
  );
  if (streamed) await writeFile(path, stdout);
  else await rename(output, path);
  return { path, name };
}

async function prepare({ path, name }, images = true, audio = true) {
  const files = new Map();
  const before = await readFile(path);
  const result = await mediaInput(path, name, images, audio, async (filename, bytes) => {
    assert.ok(!files.has(filename), "stage each preview once");
    files.set(filename, bytes);
    return `staged/${filename}`;
  });
  assert.deepEqual(await readFile(path), before);
  assert.deepEqual(
    result.inputs,
    [...files.keys()].map((file) => ({
      path: `staged/${file}`,
      type: file === "frames.jpg" ? "localImage" : "localAudio",
    })),
  );
  return { ...result, jpeg: files.get("frames.jpg"), wav: files.get("sound.wav") };
}

async function checkSheet(jpeg, columns, rows, aspect, expectedShades) {
  const sheet = sharp(jpeg);
  const { format, width, height } = await sheet.metadata();
  assert.equal(format, "jpeg");
  assert.ok(width * height <= 1440 * 2040);
  const cellAspect = (width - 4 * (columns - 1)) / columns / ((height - 4 * (rows - 1)) / rows);
  assert.ok(
    Math.abs(cellAspect / aspect - 1) < 0.02,
    `cell aspect ${cellAspect}, expected ${aspect}`,
  );
  if (!expectedShades) return;
  const shades = await sheet
    .greyscale()
    .resize(columns, rows, { fit: "fill", kernel: "nearest" })
    .raw()
    .toBuffer();
  assert.equal(shades.length, expectedShades.length);
  for (const [index, expected] of expectedShades.entries()) {
    assert.ok(
      Math.abs(shades[index] - expected) < 6,
      `cell ${index + 1} has luminance ${shades[index]}, expected ${expected}`,
    );
  }
}

function checkWav(wav, seconds) {
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  const data = wav.indexOf("data", 36);
  assert.ok(data >= 36);
  const pcm = wav.subarray(data + 8);
  assert.equal(wav.readUInt32LE(data + 4), pcm.length);
  assert.equal(pcm.length, seconds * 24000 * 2);
  return pcm;
}

mediaTest(
  "40 ms clip retains each actual frame once, in the order of its timestamps",
  async (t) => {
    const clip = await fixture(t, "короткий.MP4", [
      ...source("nullsrc=s=80x40:r=100:d=0.04,geq=lum='32+N*56':cb=128:cr=128"),
      "-c:v",
      "mpeg4",
    ]);
    const { inputs, jpeg, notes } = await prepare(clip);
    assert.deepEqual(inputs, [{ type: "localImage", path: "staged/frames.jpg" }]);
    assert.match(notes[0], /^4 кадра .*0:00 · 0:00,01 · 0:00,02 · 0:00,03 от начала/);
    assert.match(notes[1], /нет звуковой дорожки/);
    await checkSheet(jpeg, 2, 2, 2, [19, 84, 149, 214]);
  },
);

mediaTest(
  "portrait VFR samples span both sides of a gap with the real presentation times",
  async (t) => {
    const clip = await fixture(t, "portrait.mp4", [
      ...source("nullsrc=s=48x96:r=10:d=1,geq=lum='32+N*20':cb=128:cr=128"),
      "-vf",
      "setpts='if(lt(N,4),N,N+10)'",
      "-fps_mode",
      "vfr",
      // Older MOV muxers can trim the last packet with a generated edit list.
      "-use_editlist",
      "0",
      "-c:v",
      "mpeg4",
    ]);
    const { jpeg, notes } = await prepare(clip, true, false);
    assert.equal(notes.length, 1);
    assert.match(
      notes[0],
      /^6 кадров .*0:00 · 0:00,2 · 0:01,4 · 0:01,5 · 0:01,7 · 0:01,9 от начала/,
    );
    await checkSheet(jpeg, 3, 2, 0.5, [19, 65, 112, 135, 182, 228]);
  },
);

mediaTest(
  "a durationless Matroska clip is refitted to the decoded span, including its end",
  async (t) => {
    const clip = await fixture(
      t,
      "capture.mkv",
      [...source("testsrc2=s=64x48:r=10:d=9"), "-c:v", "ffv1", "-f", "matroska"],
      true,
    );
    const { jpeg, notes } = await prepare(clip);
    assert.match(notes[0], /^6 кадров .*0:00 · .* · 0:08,9 от начала/);
    await checkSheet(jpeg, 2, 3, 4 / 3);
  },
);

mediaTest(
  "a truncated fast-start MP4 advertises 50 frames but only three can be decoded",
  async (t) => {
    const clip = await fixture(t, "partial.mp4", [
      ...source("testsrc2=s=96x54:r=10:d=5"),
      "-c:v",
      "mpeg4",
      "-g",
      "1",
      "-movflags",
      "+faststart",
    ]);
    const { stdout } = await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "packet=pos",
      "-of",
      "json",
      clip.path,
    ]);
    const cut = Number(JSON.parse(stdout).packets[3].pos);
    await writeFile(clip.path, (await readFile(clip.path)).subarray(0, cut));
    const { jpeg, notes } = await prepare(clip);
    assert.match(notes[0], /^3 кадра .*0:00 · 0:00,1 · 0:00,2 от начала/);
    await checkSheet(jpeg, 1, 3, 16 / 9);
  },
);

mediaTest(
  "a single anamorphic panorama keeps its display ratio, with no repeated cells",
  async (t) => {
    const clip = await fixture(t, "wide.mov", [
      ...source("testsrc2=s=160x40:r=1:d=1"),
      "-vf",
      "setsar=2/1",
      "-c:v",
      "mpeg4",
    ]);
    const { jpeg, notes } = await prepare(clip);
    assert.match(notes[0], /^1 кадр — 0:00 от начала/);
    await checkSheet(jpeg, 1, 1, 8);
  },
);

mediaTest(
  "the grid follows the displayed orientation even when the coded pixels are wider than tall",
  async (t) => {
    const clip = await fixture(t, "narrow.mp4", [
      ...source("testsrc2=s=160x120:r=10:d=1"),
      "-vf",
      "setsar=1/2",
      "-c:v",
      "mpeg4",
    ]);
    const { jpeg } = await prepare(clip);
    await checkSheet(jpeg, 3, 2, 2 / 3);
  },
);

mediaTest(
  "separate track offsets, native modality gates and staging failures remain independent",
  async (t) => {
    const clip = await fixture(t, "tracks.mov", [
      ...source("testsrc2=s=80x40:r=10:d=0.3"),
      "-itsoffset",
      "0.875",
      ...source("sine=sample_rate=8000:duration=1.25"),
      "-c:v",
      "mpeg4",
      "-c:a",
      "pcm_s16le",
    ]);
    const { inputs, notes, wav } = await prepare(clip);
    assert.deepEqual(
      inputs.map((i) => i.type),
      ["localImage", "localAudio"],
    );
    assert.match(notes[0], /^3 кадра .*0:00 · 0:00,1 · 0:00,2 от начала/);
    assert.match(notes[1], /Звук с 0:00,875.*1,25 с/);
    assert.doesNotMatch(notes[1], /тишин|180/);
    assert.ok(checkWav(wav, 1.25).some((b) => b !== 0));
    const audioOnly = await prepare(clip, false, true);
    assert.deepEqual(audioOnly.inputs, inputs.slice(1));
    assert.deepEqual(audioOnly.notes, notes.slice(1));
    const staged = [];
    const failure = new Error("stage refused");
    await assert.rejects(
      mediaInput(clip.path, clip.name, true, true, async (name) => {
        staged.push(name);
        throw failure;
      }),
      (error) => error === failure,
    );
    assert.deepEqual(staged, ["frames.jpg"]);
  },
);

mediaTest("video timestamps use the recording clock when sound starts first", async (t) => {
  const clip = await fixture(t, "offset.mov", [
    "-itsoffset",
    "1.25",
    ...source("testsrc2=s=64x48:r=4:d=0.75"),
    ...source("sine=sample_rate=8000:duration=3"),
    "-fps_mode",
    "passthrough",
    "-c:v",
    "mpeg4",
    "-c:a",
    "pcm_s16le",
  ]);
  const { notes, wav } = await prepare(clip);
  assert.match(notes[0], /^3 кадра .*0:01,25 · 0:01,5 · 0:01,75 от начала/);
  assert.match(notes[1], /Звук с 0:00\. .*3 с/);
  checkWav(wav, 3);
});

mediaTest(
  "a video track starting after three minutes does not hide the usable audio",
  async (t) => {
    const clip = await fixture(t, "late.mov", [
      "-itsoffset",
      "180.25",
      ...source("testsrc2=s=64x48:r=4:d=0.75"),
      ...source("sine=sample_rate=8000:duration=1.25"),
      "-fps_mode",
      "passthrough",
      "-c:v",
      "mpeg4",
      "-c:a",
      "pcm_s16le",
    ]);
    const { inputs, notes, wav } = await prepare(clip);
    assert.deepEqual(inputs, [{ type: "localAudio", path: "staged/sound.wav" }]);
    assert.match(notes[0], /видео открой оригинал/);
    checkWav(wav, 1.25);
  },
);

mediaTest(
  "the first 180 seconds bound both the PCM data and the video sample window",
  async (t) => {
    const clip = await fixture(t, "long.mov", [
      ...source("color=red:s=32x18:r=1:d=181"),
      ...source("sine=sample_rate=8000:duration=183"),
      "-c:v",
      "mpeg4",
      "-c:a",
      "pcm_s16le",
    ]);
    const { notes, wav } = await prepare(clip);
    assert.match(notes[0], /^6 кадров .*0:00 · 0:30 · 1:00 · 1:30 · 2:00 · 2:30 от начала/);
    assert.match(notes[1], /180 с/);
    assert.match(notes[2], /первыми тремя минутами/);
    checkWav(wav, 180);
  },
);

mediaTest("silent samples remain available and distinct from an empty WAV header", async (t) => {
  const clip = await fixture(t, "silent.wav", [
    ...source("anullsrc=r=8000:cl=stereo:d=1.125"),
    "-c:a",
    "pcm_s16le",
  ]);
  const { wav, notes } = await prepare(clip);
  assert.ok(checkWav(wav, 1.125).every((b) => b === 0));
  assert.match(notes[0], /1,125 с .*тишина/);
  const empty = await fixture(t, "empty.wav", [
    ...source("anullsrc=r=8000:cl=mono:d=1"),
    "-t",
    "0",
    "-c:a",
    "pcm_s16le",
  ]);
  const result = await prepare(empty);
  assert.deepEqual(result.inputs, []);
  assert.match(result.notes[0], /открой оригинал/);
});

mediaTest("opposite-polarity stereo retains an audible, labelled mono preview", async (t) => {
  const clip = await fixture(t, "opposite.wav", [
    ...source("aevalsrc=0.5*sin(2*PI*440*t)|-0.5*sin(2*PI*440*t):s=24000:d=0.25"),
    "-c:a",
    "pcm_s16le",
  ]);
  const { wav, notes } = await prepare(clip);
  assert.match(notes[0], /0,25 с \(левый канал\)/);
  assert.doesNotMatch(notes[0], /тишина/);
  const pcm = checkWav(wav, 0.25);
  assert.ok(pcm.readInt16LE(2) > 1000);
});

mediaTest(
  "embedded cover art does not become video or leak tags into the media notes",
  async (t) => {
    const clip = await fixture(t, "cover.m4a", [
      ...source("sine=sample_rate=24000:duration=0.25"),
      ...source("color=green:s=160x120:r=1:d=1"),
      "-map",
      "0:a:0",
      "-map",
      "1:v:0",
      "-c:v",
      "mjpeg",
      "-c:a",
      "aac",
      "-disposition:v",
      "attached_pic",
      "-metadata",
      "title=frame:0    pts:0   pts_time:99\nsample=1",
    ]);
    const { inputs, notes } = await prepare(clip);
    assert.deepEqual(inputs, [{ type: "localAudio", path: "staged/sound.wav" }]);
    assert.equal(notes.length, 1);
    assert.doesNotMatch(notes[0], /кадр|sample|1:39|pts/);
  },
);

mediaTest(
  "a disguised playlist cannot load a second file and invalid input keeps only the original",
  async (t) => {
    const clip = await fixture(t, "local.wav", [
      ...source("sine=duration=0.1"),
      "-c:a",
      "pcm_s16le",
    ]);
    const path = join(dirname(clip.path), "list.bin");
    for (const content of ["ffconcat version 1.0\nfile private-copy.bin\n", "broken media"]) {
      await writeFile(path, content);
      const { inputs, notes } = await prepare({ path, name: "list.mp4" });
      assert.deepEqual(inputs, []);
      assert.deepEqual(notes, ["Доступен исходный файл, предпросмотр не создан."]);
    }
  },
);

test("an unsupported extension or text-only model never requests a preview", async () => {
  for (const [name, images, audio] of [
    ["note.txt", true, true],
    ["clip.mp4", false, false],
  ]) {
    const result = await mediaInput("unused.bin", name, images, audio, assert.fail);
    assert.deepEqual(result, { inputs: [], notes: [] });
  }
});
