"""Local media analysis worker for studio-rhythm.mjs."""
import json
import math
from pathlib import Path
import sys

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont

MAX_SEC, MAX_FRAMES, MAX_IMAGES = 180, 21600, 24
RATE = 16000
FORMATS = {'mp4': 'mov', 'm4v': 'mov', 'mov': 'mov', 'avi': 'avi', 'flv': 'flv',
           'webm': 'matroska', 'mkv': 'matroska', 'mpg': 'mpeg', 'mpeg': 'mpeg'}


class InvalidMedia(Exception):
    pass


def check_length(seconds):
    if seconds > MAX_SEC + 1e-6:
        raise InvalidMedia('原片超过 180 秒，请先截取短片；未自动截断')


def open_media(handle):
    # Pass already-opened bytes, never a URL. Pin the demuxer to exclude
    # playlists/concat, disallow nested file/network opens and MOV data refs.
    return av.open(handle, format=FORMATS[Path(handle.name).suffix[1:].lower()],
                   options={'protocol_whitelist': 'pipe', 'enable_drefs': '0'})


def video_stream(container):
    video = next((s for s in container.streams.video
                  if not s.disposition & av.stream.Disposition.attached_pic), None)
    if video is None:
        raise InvalidMedia('未找到可解码的视频轨道')
    if video.width * video.height > 4096 * 2160:
        raise InvalidMedia('视频分辨率超过 4K 分析上限')
    video.thread_count = 4
    return video


def scan(file, warnings):
    times, thumbs = [], []
    with open(file, 'rb') as handle, open_media(handle) as container:
        video = video_stream(container)
        declared = float((video.duration or 0) * video.time_base)
        check_length(declared)
        step = 1 / float(video.average_rate or 30)
        origin = float((video.start_time or 0) * video.time_base)
        fallback = False
        for frame in container.decode(video):
            if len(times) >= MAX_FRAMES or frame.width * frame.height > 4096 * 2160:
                raise InvalidMedia('超出 21600 帧或 4K 分析上限，未截断视频')
            if not times and frame.time is not None:
                origin = frame.time
            t = frame.time - origin if frame.time is not None else -1
            if t < 0 or (times and t <= times[-1]):
                t = times[-1] + step if times else 0
                fallback = True
            check_length(t)
            times.append(t)
            thumbs.append(frame.reformat(width=40, height=30, format='rgb24').to_ndarray())
        if not times:
            raise InvalidMedia('原片未解出有效视频帧')
        if fallback:
            warnings.append('部分视频时间戳缺失或乱序，已按帧率估算相应时刻')
        # Prefer the video track, not the container (audio often has padding).
        tail = float((frame.duration or 0) * video.time_base) or step
        decoded = times[-1] + tail
        duration = declared if times[-1] < declared and abs(decoded - declared) < max(.15, tail) else decoded
        if declared and abs(decoded - declared) > max(.15, tail):
            warnings.append('解码时长与视频轨标记不符，按实际解码帧计算，请检查片尾')
        check_length(duration)
        if container.duration and abs(container.duration / av.time_base - duration) > .1:
            warnings.append(f'容器时长 {container.duration / av.time_base:.3f} 秒，按视频轨 {duration:.3f} 秒对齐音画')
        if len(container.streams.audio) > 1:
            warnings.append('原片有多条音轨，仅分析第一条')
        return origin, round(duration, 6), times, thumbs, bool(container.streams.audio)


def delta(a, b):
    return float(np.abs(a.astype(np.int16) - b).mean())


def boundaries(times, thumbs, warnings):
    # Bridge brief bright pulses before computing scene deltas. A -> flash -> A
    # is not a cut; A -> flash -> B still tests A against B, even if FFmpeg's
    # adjacent-frame scene score would cancel the two jumps.
    light = np.array([x.mean() for x in thumbs])
    flash = set()
    i = 1
    while i < len(times) - 1:
        if light[i] - light[i - 1] > 13:
            j = i + 1
            while j < len(times) and times[j] - times[i] <= .16:
                if light[i] - light[j] > 11 and (light[i] > 190 or light[j] < light[i - 1] + 10):
                    flash.update(range(i, j))
                    break
                j += 1
        i = j if i in flash else i + 1
    valid = [i for i in range(len(times)) if i not in flash]
    # Absolute spatial RGB difference, gated by local motion and histogram
    # change. This also catches similarly bright but differently coloured cuts.
    diffs = [0.] + [delta(thumbs[a], thumbs[b]) for a, b in zip(valid, valid[1:])]
    cuts, transitions = [0], []
    for k, d in enumerate(diffs):
        if d < 24:
            continue
        left, right = valid[k - 1], valid[k]
        near = diffs[max(1, k - 4):k] + diffs[k + 1:k + 5]
        baseline = float(np.median(near)) if near else 0
        hist = [np.bincount((thumbs[n] >> 4).ravel(), minlength=16) for n in (left, right)]
        shift = np.abs(hist[0] - hist[1]).sum() / (2 * thumbs[left].size)
        if d >= 65 or (d > baseline * 2.25 and (d >= 36 or shift >= .15)):
            # Two successive jumps can be a single blend/flash settling into
            # the new shot. Require evidence, not a blanket minimum shot length.
            if len(cuts) > 1 and cuts[-1] == left and times[right] - times[left] <= .1:
                before = valid[k - 2]
                bridge = delta(thumbs[before], thumbs[right])
                settle = d < .55 * diffs[k - 1] and light[left] - light[right] > 11
                blend = bridge > max(d, diffs[k - 1]) * 1.15
                if settle or blend:
                    transitions.append(right)
                    continue
            cuts.append(right)
    if transitions:
        warnings.append(f'发现 {len(transitions)} 处相邻跳变疑似同一转场，按首个切点合并，请复核')
    if flash:
        warnings.append(f'已跨过 {len(flash)} 帧疑似短时亮闪比较前后画面，切点按闪后首帧计，请复核')
    if len(cuts) == 1:
        warnings.append('未检测到明显硬切，按一个连续镜头处理；渐变或相似画面切换可能漏检')
    return cuts, flash


def motion(frames, times, thumbs):
    # Frame differences measure motion/change, not character poses. Exclude
    # shot boundaries and bright pulses; suppress noisy near-duplicate peaks.
    scores = np.array([0.] + [delta(thumbs[a], thumbs[b]) for a, b in zip(frames, frames[1:])])
    threshold = max(5., 1.35 * np.median(scores))
    peaks = []
    for k in np.flatnonzero(scores >= threshold):
        if scores[k] < max(scores[max(0, k - 2):k + 3]):
            continue
        if peaks and times[frames[k]] - times[frames[peaks[-1]]] < .24:
            if scores[k] > scores[peaks[-1]]:
                peaks[-1] = k
        else:
            peaks.append(k)
    return {frames[k]: scores[k] for k in peaks}


def sample(times, thumbs, duration, cuts, flash, warnings):
    shots, candidates, peaks = [], [], []
    for a, b in zip(cuts, cuts[1:] + [len(times)]):
        start, end = round(times[a], 6), round(times[b], 6) if b < len(times) else duration
        if end <= start:
            raise InvalidMedia('视频时间轴异常，无法区分相邻镜头')
        rows = [n for n in range(a, b) if n not in flash]
        candidates.append(rows)
        peaks.append(motion(rows, times, thumbs))
        shots.append(dict(timeStart=start, timeEnd=end, durationSec=round(end - start, 6),
                          motionTimes=[round(times[n], 6) for n in peaks[-1]], frameIndices=[]))
    # Reserve one per shot. Then split the least covered shot until we have
    # first/last states and roughly 0.4s intervals, or exhaust 24 x 15 cells.
    budget = MAX_IMAGES * 15
    counts = [0] * len(shots)
    for i in np.linspace(0, len(shots) - 1, min(budget, len(shots))).round().astype(int):
        counts[i] = 1
    desired = [min(len(rows), 1 if s['durationSec'] < .18 else math.ceil(s['durationSec'] / .4) + 1)
               for s, rows in zip(shots, candidates)]
    while sum(counts) < min(budget, sum(desired)):
        i = max((i for i in range(len(shots)) if counts[i] < desired[i]),
                key=lambda i: shots[i]['durationSec'] / counts[i])
        counts[i] += 1
    if len(shots) > budget:
        warnings.append(f'共 {len(shots)} 镜，24 张拼图只覆盖 {budget} 镜；未覆盖镜头仍保留时间轴')
    elif sum(desired) > budget:
        warnings.append('达到 24 张拼图上限，已优先覆盖每镜，部分动作采样间距可能超过 0.5 秒')
    selected = []
    for i, (shot, count) in enumerate(zip(shots, counts)):
        if not count:
            continue
        rows = candidates[i]
        span = shot['durationSec'] / count
        mean = {n: thumbs[n].mean() for n in rows}
        cursor = 0
        for j in range(count):
            # Bias the first/last sample towards the edges, the interior towards
            # measured motion peaks. Keep time order even with irregular PTS.
            offset = .5 if count == 1 else .13 if j == 0 else .87 if j == count - 1 else .5
            target = shot['timeStart'] + (j + offset) * span
            def cost(p):
                n = rows[p]
                edge = .6 if mean[n] < 12 or mean[n] > 237 else 0
                bonus = min(.33, peaks[i].get(n, 0) / 48) if 0 < j < count - 1 else 0
                return abs(times[n] - target) / span + edge - bonus
            pos = min(range(cursor, len(rows) - (count - j) + 1), key=cost)
            cursor = pos + 1
            selected.append((rows[pos], i))
    return shots, selected


def sheets(file, directory, selected, times, shots):
    # Decode by ordinal, not random seek or rounded FPS, for VFR accuracy.
    # 3x2, 4x3 or 5x3 for portrait; transpose the layout for landscape.
    count = len(selected)
    cols, rows = (3, 2) if count <= 144 else (4, 3) if count <= 288 else (5, 3)
    per_page = cols * rows
    labels, j = [], 0
    font = ImageFont.load_default(size=19)
    with open(file, 'rb') as handle, open_media(handle) as container:
        for n, frame in enumerate(container.decode(video_stream(container))):
            expected, shot = selected[j]
            if n != expected:
                continue
            if not j:
                w, h = frame.width, frame.height
                if abs(frame.rotation) == 90:
                    w, h = h, w
                if w > h:
                    cols, rows = rows, cols
                ratio = min(1., 1536 / (cols * w), (1536 / rows - 27) / h)
                width, height = max(155, round(w * ratio)), max(1, round(h * ratio))
            scale = min(1., width / w, height / h)
            image = frame.reformat(max(1, round(frame.width * scale)), max(1, round(frame.height * scale)), 'rgb24').to_image()
            if frame.rotation:
                image = image.rotate(frame.rotation, expand=True)
            page, cell = divmod(j, per_page)
            if not cell:
                canvas = Image.new('RGB', (min(cols, count - j) * width,
                                          math.ceil(min(per_page, count - j) / cols) * (height + 27)))
                draw = ImageDraw.Draw(canvas)
                labels.append([])
            x, y = cell % cols * width, cell // cols * (height + 27)
            canvas.paste(image, (x + (width - image.width) // 2, y))
            draw.text((x + 3, y + height + 2), f'#{shot + 1}  {times[n]:.3f}s', font=font, fill='white')
            labels[-1].append(round(times[n], 6))
            indices = shots[shot]['frameIndices']
            if not indices or indices[-1] != page:
                indices.append(page)
            j += 1
            if j == count or j % per_page == 0:
                with (Path(directory) / f'{page}.jpg').open('xb') as out:
                    canvas.save(out, format='JPEG', quality=87)
            if j == count:
                break
        if j != count:
            raise InvalidMedia('原片二次解码时帧数改变，无法定位全部代表帧')
    return labels


def analyze_video(file, directory):
    warnings = []
    origin, duration, times, thumbs, has_audio = scan(file, warnings)
    cuts, flash = boundaries(times, thumbs, warnings)
    shots, selected = sample(times, thumbs, duration, cuts, flash, warnings)
    frame_times = sheets(file, directory, selected, times, shots)
    # Mean presentation rate for stepping in the review pane. Event seeks still use PTS.
    return dict(origin=origin, durationSec=duration, fps=round(len(times) / duration, 6), hasAudio=has_audio, shots=shots,
                frameTimes=frame_times, warnings=warnings)


def local_model():
    folder = Path(__file__).resolve().parent.parent / 'data' / 'resources' / 'asr'
    required = ('model.bin', 'config.json', 'tokenizer.json')
    if folder.is_dir() and not folder.is_symlink() and all(
            (folder / name).is_file() and not (folder / name).is_symlink() for name in required):
        return folder
    return None


def pcm(file, origin, duration):
    samples = np.zeros(math.ceil(RATE * duration), dtype=np.float32)
    with open(file, 'rb') as handle, open_media(handle) as container:
        resampler = av.AudioResampler(format='flt', layout='mono', rate=RATE)
        cursor = 0
        for frame in container.decode(audio=0):
            for chunk in resampler.resample(frame):
                a = round((chunk.time - origin) * RATE) if chunk.time is not None else cursor
                cursor = a + chunk.samples
                if a >= len(samples):
                    return samples
                if cursor > 0:
                    samples[max(a, 0):cursor] = chunk.to_ndarray().ravel()[max(0, -a):len(samples) - a]
    return samples


def onsets(audio):
    # Increasing energy in 20 ms windows, compared to a trailing 80 ms mean.
    # Local maxima are acoustic accents, not a claimed beat grid or speech.
    hop = RATE // 50
    blocks = audio[:len(audio) // hop * hop].reshape(-1, hop)
    if len(blocks) < 5:
        return []
    rms = np.sqrt(np.mean(blocks ** 2, axis=1))
    rise = rms[4:] - np.convolve(rms[:-1], np.ones(4) / 4, mode='valid')
    floor = max(.0005, np.percentile(rise, 90), .03 * rms.max())
    hits = []
    for i in np.flatnonzero(rise >= floor):
        if rise[i] < max(rise[max(0, i - 3):i + 4]):
            continue
        if hits and i - hits[-1] < 9:
            if rise[i] > rise[hits[-1]]:
                hits[-1] = i
        else:
            hits.append(i)
    return [(int(i) + 4) / 50 for i in hits]


def analyze_audio(file, origin, duration, wav):
    audio = pcm(file, float(origin), float(duration))
    if not np.isfinite(audio).all():
        raise InvalidMedia('音轨解码异常')
    if np.max(np.abs(audio)) < .001:
        return dict(onsetTimes=[], silent=True)
    with open(wav, 'xb') as out:
        np.save(out, audio, allow_pickle=False)
    return dict(onsetTimes=onsets(audio), silent=False)


def transcribe(wav, duration):
    def empty(reason):
        return dict(transcript=[], audioStatus=reason + '，不提供台词', warnings=[])

    folder = local_model()
    if not folder:
        return empty('未放入可选的离线语音模型，已完成节奏分析')
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return empty('本机未安装可用的 faster-whisper')
    engine = WhisperModel(str(folder), device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)
    audio = np.load(wav, allow_pickle=False)
    segments, _ = engine.transcribe(audio, language='zh', vad_filter=True, beam_size=3,
                                   vad_parameters={'threshold': .30, 'min_silence_duration_ms': 400},
                                   condition_on_previous_text=False, word_timestamps=True)
    transcript = []
    low_confidence = 0
    for seg in segments:
        text = seg.text.strip()
        start, end = round(max(0., seg.start), 3), min(float(duration), round(seg.end, 3))
        if not text or end <= start:
            continue
        if seg.no_speech_prob > .6 or seg.avg_logprob < -1 or seg.compression_ratio > 2.4:
            low_confidence += 1
            continue
        # Keep the recognizer's word offsets for dialogue spanning a cut.
        words = [dict(start=max(start, min(end, round(w.start, 3))),
                      end=max(start, min(end, round(w.end, 3))), text=w.word)
                 for w in (seg.words or []) if w.word]
        line = dict(start=start, end=end, text=text)
        if words and ''.join(w['text'] for w in words).strip() == text:
            line['words'] = words
        transcript.append(line)
    if not transcript:
        return empty(f'本地中文 ASR未识别出可信语音，不能据此断定无对白')
    warnings = [f'舍弃 {low_confidence} 个低置信度语音段'] if low_confidence else []
    return dict(transcript=transcript, audioStatus=f'本地中文 ASR识别 {len(transcript)} 段，可能含歌词或漏字，内容及时间需复核', warnings=warnings)


if __name__ == '__main__':
    try:
        result = {'video': analyze_video, 'audio': analyze_audio, 'asr': transcribe}[sys.argv[1]](*sys.argv[2:])
    except InvalidMedia as exc:
        result = dict(error=str(exc))
    except Exception as exc:
        stage = '视频解码或抽帧' if sys.argv[1] == 'video' else '音频解码或本地中文 ASR'
        result = dict(error=f'{stage}失败（{type(exc).__name__}）')
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
