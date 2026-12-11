# 角色造型室 ComfyUI 接入说明

角色造型室把 ComfyUI 作为图片 Provider 接入，保留现有的角色库、造型参数、任务轮询和资产回填流程。

## 1. Provider 配置

在管理端“大模型管理”中新增 Provider：

- 类型：`image`
- 平台：`comfyui`
- 接口地址：例如 `http://127.0.0.1:8188`
- 模型标识：例如 `comfy-character`
- Key：远端 ComfyUI 需要鉴权时填写；本地服务可留空

`config_json` 示例：

```json
{
  "engine": "comfyui",
  "model": "comfy-character",
  "poll_interval_ms": 1500,
  "max_wait_ms": 300000,
  "negative_prompt": "身份变化，换脸，多余人物，错误手指，扭曲肢体，文本，水印",
  "workflow": {}
}
```

`workflow` 必须是 ComfyUI 的 API 格式工作流，而不是界面导出的普通 workflow JSON。

## 2. 工作流占位符

后端提交前会把占位符替换为上传到 ComfyUI 的真实文件名：

| 占位符 | 含义 |
| --- | --- |
| `{{image}}` | 人物参考图 |
| `{{garment_image}}` | 服装参考图 |
| `{{mask_image}}` | 换装遮罩，白色为替换区域，黑色为保留区域 |
| `{{prompt}}` | 角色参数和用户描述组成的提示词 |
| `{{negative_prompt}}` | 负向提示词 |
| `{{seed}}` | 随机种子 |
| `{{mode}}` | `face`、`outfit`、`body` 或 `character` |
| `{{aspect_ratio}}` | 画幅比例，默认 `9:16` |

如果工作流中出现 `{{garment_image}}`，换装请求必须带服装图；出现 `{{mask_image}}` 时必须带遮罩。否则后端会返回明确的参数错误。

## 3. 推荐工作流

### 换装

建议节点链路：

1. `LoadImage` 读取 `{{image}}`
2. `LoadImage` 读取 `{{garment_image}}`
3. `LoadImageMask` 读取 `{{mask_image}}`
4. 衣物体检/试衣节点生成人物新服装
5. 人脸身份保持节点锁定五官
6. `VAEDecode`
7. `SaveImage`

可替换的试衣实现包括 IDM-VTON、CatVTON、OOTDiffusion、Leffa 或 FitDiT 对应的 ComfyUI 节点。正式商用前必须逐个核对代码、模型权重和训练数据许可证。

### 脸部精修

建议：

1. `LoadImage` 读取 `{{image}}`
2. Face Parsing 生成脸部遮罩
3. ControlNet / IP-Adapter / InstantID 保持人物身份
4. 根据 `{{prompt}}` 做脸部重绘
5. `VAEDecode`
6. `SaveImage`

前端滑杆的即时效果由 MediaPipe Face Landmarker 和 Canvas 完成，用于操作反馈；最终清晰结果仍以 ComfyUI 输出为准。

## 4. 异步流程

```text
前端确认生成
  -> POST /api/character-studio/renders
  -> 后端上传人物图、服装图和遮罩图到 ComfyUI
  -> POST /prompt
  -> 返回 providerId + prompt_id
  -> 前端轮询 POST /api/character-studio/renders/poll
  -> 后端 GET /history/{prompt_id}
  -> 下载 /view 图片并写入现有 StorageClient
  -> 返回新的角色资产 URL
```

现有前端轮询、进度展示和角色资产回填不需要改动协议。
