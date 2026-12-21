# 模型接入与故障排查

## 最小配置

运行 `npm run setup` 后，用文本编辑器打开仓库根目录的 `.env`，不要改 `.env.example`。先填下面三项，替换全部占位符：

```dotenv
WRITER_BASE_URL=https://example.invalid/v1
WRITER_MODEL=填写服务商提供的模型ID
WRITER_API_KEY=填写自己的密钥
```

上面的域名特意不可访问。地址应当是 API 根路径，而非网页登录页、模型分享链接或完整调用路径。比如对话接口以 `/v1/chat/completions` 结尾，地址就写到 `/v1`。末尾的 `/` 可省。含 `#` 的值请加双引号。保存后去 [设置页](http://127.0.0.1:8787/setup) 点「重新检查」。切换服务前等进行中的任务结束。

- 所有角色只从这份文件取模型配置，不继承终端或其他应用的同名凭据。服务端使用 `Authorization: Bearer …`。不要在 URL 中放用户名、密码、查询参数或锚点，不支持 HTTP 跳转。
- 远程服务必须用 HTTPS 并填写密钥。只有 `127.0.0.1`、`localhost` 或 `[::1]` 上的服务可以用 HTTP、留空密钥。例如本机兼容服务器可填 `http://127.0.0.1:8000/v1`，前提是你已启动它。
- 设置页只检查字段和地址格式，不验证额度、服务是否在线或模型是否支持指定能力。配置状态不会显示你的密钥。不要把 `.env` 发到聊天或问题报告中。

## 对话与图像

写作、审稿、视觉分别填写 `WRITER`、`REVIEWER`、`VISION` 前缀下的 `_BASE_URL`、`_MODEL`、`_API_KEY`。每组独立，未配置的视觉任务不会把图片发给写作服务。候选 AI 填充需要本地参考帧、视觉与审稿两组；手工审核不需要。

- 对话使用 `POST /chat/completions`，请求包含 `model`、`messages`、`max_tokens`、`stream:false`。读取 `choices[0].message.content` 的文本。拆场和审稿要求该文本能解析为 JSON。每组可用 `_MAX_TOKENS` 限制输出，默认 8192，实际取任务上限与此值的较小者。
- 视觉沿用对话接口，用户消息是 `text` 和 `image_url` 数组，图片使用 `data:image/…;base64,…`。只有文本能力的模型无法代替它。
- `IMAGE` 对应 `POST /images/generations`，JSON 字段为 `model`、`prompt`、`size`。带参考图时请求 `POST /images/edits`，使用 multipart 表单，附件字段为 `image[]`。服务需要返回 `data[0].b64_json` 编码的 PNG，不支持只返回下载链接。请求尺寸按横、竖、方映射为 1536×1024、1024×1536、1024×1024，目标画幅也会写进提示词。

## 视频网关

`VIDEO_BASE_URL` 和 `VIDEO_API_KEY` 是三档共用的服务和密钥。`VIDEO_MODEL` 标准档、`VIDEO_LONG_MODEL` 长片场、`VIDEO_FAST_MODEL` 快速试片均填写实际模型 ID。工作台显示的 `video`、`video-long`、`video-fast` 是本地角色名，不是厂商型号。档位缺失时不会悄悄切换模型。

这是共享版约定的网关协议，并非所有视频厂商的统一标准。先核对三步，用自己的适配服务或者改 [视频适配器](../tools/studio-platform.mjs)。

1. `POST /videos`，请求如下，响应示例 `{"id":"job_001"}`。ID 允许 1–160 个英文字母、数字、下划线与连字符。

```json
{
  "model": "your-video-model",
  "prompt": "纸飞机从书页间飞起，镜头跟到窗边。",
  "duration": 5,
  "resolution": "720p",
  "ratio": "9:16",
  "images": [], "audio": [], "videos": []
}
```

2. `GET /videos/job_001` → `{"status":"processing"}`。支持 `queued`、`processing`、`in_progress`、`completed`；其他状态视为失败。默认每 10 秒查询，等待约 15 分钟。
3. `GET /videos/job_001/content` → `Content-Type: video/mp4` 与 MP4 字节流，最多 512 MiB。网关需直接返回文件，不能重定向到存储桶。

时长为整数秒，标准和试片 4–15 秒，长片场 4–30 秒。参考按类型分别编号，`@图片1` 指向 `images[0]`。本地文件通过 data URI 提交，单个不超过 48 MiB；标准和试片最多 9 图、3 音、3 视频，长片场最多 30 图、10 音、10 视频。实际限制还取决于服务方，请先用短片场、小文件测试。

## 排错顺序

1. **提示未配置**：确认打开了运行目录下的 `.env` 而非 `.env.txt`，检查角色前缀。不同角色即便使用同一模型也要分别填字段。
2. **401 / 403**：检查授权范围和密钥有效性。**404**：检查是否多写了接口路径。**400 / 422**：核对模型 ID、参数、附件格式及长度限制。不要把原始请求头贴到工单里。
3. **无法解析 JSON**：尝试更短的脚本，核对输出上限以及是否能按模板返回结构化文本。
4. **视频超时或回执不明**：先用原任务 ID 查服务记录和账单；没有 ID 也先按提交时间查。页面超时不等于没计费，不要直接重发。
