"""Make silent, per-scene motion references in one pass; never render a final video."""
import json
import sys
from pathlib import Path
from fractions import Fraction
import av


def export(source, directory, windows):
    rate = 24
    outputs = []
    with av.open(source, options={'protocol_whitelist': 'file,pipe'}) as media:
        video = next(s for s in media.streams.video if not s.disposition & av.stream.Disposition.attached_pic)
        video.thread_type = 'AUTO'
        frames = (f for f in media.decode(video) if f.pts is not None)
        current = next(frames)
        base = float(current.time)
        lookahead = next(frames, None)
        scale = min(1., 1280/max(current.width, current.height), 720/min(current.width, current.height))
        width, height = (max(2, round(s*scale/2)*2) for s in (current.width, current.height))
        for number, (start, end) in enumerate(windows, 1):
            dest = Path(directory) / ('ref-%03d.mp4' % number)
            if dest.exists() or start < 0 or not 0 < end-start <= 15.001:
                raise ValueError('invalid motion reference range or target')
            count = max(1, round((end-start)*rate))
            with av.open(str(dest), mode='w') as clip:
                stream = clip.add_stream('libx264',rate=rate)
                rotation = current.rotation
                stream.width, stream.height = (height, width) if abs(rotation) == 90 else (width, height)
                stream.pix_fmt = 'yuv420p'
                stream.options = {'crf':'19','preset':'veryfast'}
                for index in range(count):
                    t = start + index/rate
                    # Scene cuts use millisecond timecodes. Include the true cut frame
                    # even when its PTS rounded down by half a millisecond.
                    while lookahead is not None and float(lookahead.time)-base <= t+0.000501:
                        current, lookahead = lookahead, next(frames, None)
                    if lookahead is None and t-(float(current.time)-base) > 0.5:
                        raise ValueError('input video ends before requested range')
                    # reformat can return the original frame; do not mutate the decoder's PTS.
                    if rotation:
                        image = current.reformat(width, height, 'rgb24').to_image().rotate(rotation, expand=True)
                        frame = av.VideoFrame.from_image(image)
                    else:
                        frame = av.VideoFrame.from_ndarray(current.to_ndarray(width=width,height=height,format='rgb24'), format='rgb24')
                    frame.pts, frame.time_base = index, Fraction(1, rate)
                    clip.mux(stream.encode(frame))
                clip.mux(stream.encode(None))
            outputs.append(dest.name)
    return outputs


if __name__ == '__main__':
    print(json.dumps(export(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]))))
