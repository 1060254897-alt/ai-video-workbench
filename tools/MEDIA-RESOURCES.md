# 工作台媒体模块的本地资源

所有目录都相对于仓库根目录。首次使用可保持资源库为空。只在运行副本中添加有权使用的文件，分享代码前排除整个 `data/`，其中可能包含用户文稿、媒体和审片记录。NAS 已禁用，脚本请通过本地文件导入。

| 目录 | 用途与约定 |
| --- | --- |
| `data/resources/bsegments/` | B 段视频库。支持 MP4、MOV、MKV、WebM、AVI、M4V。扫描至三层子目录，一级目录可对应分类。单次上传上限 200 MiB。只有已登记的视频可预览。 |
| `data/resources/iterate/` | 外部母版的本地副本。每份母版一个子目录，内含 `文稿素材/提示词/视频提示词/*.txt`，每个文件一场。可另放 `文稿素材/脚本.md`、`文稿素材/分镜.md`、`图片素材/` 和预览视频。文件名中的 `-4s` 表示 4 秒，未标注时按 4 秒估算。 |
| `data/resources/music/` | 本地曲库。支持 MP3、WAV、M4A、OGG、FLAC、AAC。可输入曲库内相对路径，或按文件名、子目录检索。多个关键词用空格分隔。上传上限 45 MiB，选用后复制到项目。 |
| `data/resources/ending/` | 独立运行结尾工具时放入母片、结尾片段、可选配乐及参数 JSON。可用 `--project-dir` 指定该目录下的子目录。传 `--project` 时媒体和输出路径按工作台项目目录解析，JSON 文件仍按此资源目录解析。 |
| `data/resources/fonts/` | 可选的字幕字体。仅放 TTF、OTF、TTC 普通文件，不含子目录。可用渲染选项 `fontName` 指定字体族名。默认使用系统无衬线字体，中文字幕需要本机有对应字形。 |
| `data/resources/logos/` | 可选的 `logo.png`。包装优先使用项目已导入且名称含 logo 的图片。两者都没有时不叠加标志。可用 `logo: false` 关闭。 |
| `data/resources/asr/` | 可选的本地语音识别模型，至少包含 `model.bin`、`config.json`、`tokenizer.json`。只读取本目录中的文件。缺失时保留切点、动作采样、代表帧和音频起音分析，台词列表为空。 |
| `data/resources/variants/` | 本地只读母版清单 `master.json` 及登记的媒体文件。下方说明清单格式。 |
| `data/resources/variants/pickups/<bay>/` | 本地补录音频。关联时传入子目录名 `bay` 和音频文件名 `material`。文件改变后需重新核对。 |
| `data/resources/variants/previews/<派生编号>/` | 可选的派生预览视频及 `media.json`。只接受登记的视频，不执行素材附带的脚本。 |

B 段、曲库和改编扫描会按需创建各自的根目录。重用工作台已登记的项目时，可以直接扫描有就绪提示词的项目，无需手工复制到改编库。改编写入新项目。项目文件保留在 `data/projects/`，清单、派生快照和审片记录保存在 `data/studio/`。

## 本机工具

- 将可信的本机 `ffmpeg` 和 `ffprobe` 放入 PATH。无工具时仍可管理素材和编辑文稿，渲染时会提示缺少的工具。字幕烧录需要支持 libass。没有现成配乐时，包装可在本机合成节拍，传 `autoMusic: false` 可关闭自动补乐。
- 节奏分析单独使用本机 Python 3 和 PyAV、NumPy、Pillow。仅执行随附的 `studio-rhythm.py`。输入上限为 256 MiB、180 秒、21600 帧和 4096 × 2160 像素。调用方提供并清理临时目录。离线语音识别另需 faster-whisper 和兼容的本地模型。
- 配乐主题分析和母版改编通过 `ai-controller.mjs` 调用所选角色，仅接受 `writer`、`reviewer`、`vision`。使用这两项时，脚本、分镜等文字会交给已配置的控制器。素材检索和渲染不调用 AI。
- 不接受自定义可执行文件、命令行、网络地址、链接目录或越界路径。配乐模式 `external` 及接口 `pickExternal` 沿用原接口名，候选标识为曲库内相对路径。

独立结尾示例将两段视频放在 `data/resources/ending/`，在仓库根目录运行以下命令。默认成片写入该资源目录的 `项目生成/`。

```sh
node tools/studio-ending.mjs --base base.mp4 --ending tail.mp4 --base-cut 3 --total 5 --hook none
```

## 派生清单

`studio-variants.mjs` 可直接调用。空库时 `inspect()` 返回缺项提示。清单中至少登记 A、B、C 中的一版，分别对应解说与字幕、配乐与音效、纯音效。文件名均相对清单目录。下面的占位值需换成实际文件的小写十六进制 SHA-256 校验值。

```json
{
  "title": "本地母版",
  "fps": 30,
  "duration": 5,
  "plates": [[0, 2, "字幕内容"]],
  "spoken": [{"start": 0, "end": 2, "text": "解说内容"}],
  "items": {
    "A": {"movie": "a.mp4", "sha": "<视频校验值>", "audio": "a.wav", "audioSha": "<混音校验值>"}
  }
}
```

可在每版中增加 `materials` 和 `clips` 登记分轨。每个素材条目包含 `file` 和 `sha`。每个片段用 `material` 引用条目标识，并注明 `kind`（voice、music 或 fx）、序号 `n` 和秒数 `start`。

改动画面或字幕后，需另行制作预览。将视频与如下 `media.json` 放入对应派生编号目录，`pictureKey` 取自该版 `inspect(id).audit` 中相应条目的 `photo`。仅关联补录不会更新混音。缺少媒体、校验失败或未完成审片与授权确认时，只能使用内部交接清单。模块不会自动发布。

```json
{"A":{"movie":"preview.mp4","sha":"<视频校验值>","pictureKey":"<画面校验值>"}}
```
