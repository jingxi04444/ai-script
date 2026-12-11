# Seedance 视频节点参数配置

## 后台配置方式

在大模型管理编辑 `video` 类型的火山方舟 Provider：

1. 点击“填入 Seedance 视频模板”。
2. 保存 Provider。
3. 回到画布重新打开视频节点，节点参数菜单会显示后台配置的字段和候选值。

模板会写入以下 `config_json.model_params`：

| 名称 | 字段 | 候选值 |
| --- | --- | --- |
| 画面比例 | `ratio` | `9:16, 16:9, 1:1, 4:3, 3:4, 21:9, adaptive` |
| 单镜头时长 | `duration` | `4, 5, 8, 10, 15, 30, -1` |
| 分辨率 | `resolution` | `480p, 720p, 1080p` |
| 生成有声视频 | `generate_audio` | `true, false` |
| 输出格式 | `output_format` | `mp4, mov` |
| 视频水印 | `watermark` | `false, true` |
| 参考任务类型 | `omni_reference_task_type` | `auto, reference, edit, extend` |
| 服务等级 | `service_tier` | `default, flex` |
| 返回尾帧 | `return_last_frame` | `false, true` |
| 任务有效期 | `execution_expires_after` | `3600, 21600, 86400` 秒 |
| 任务优先级 | `priority` | `0` 到 `9` |
| 草稿模式 | `draft` | `false, true` |

`duration=-1` 表示让模型根据提示词自动选择时长。参考任务类型仅在提供参考图片、参考视频或参考音频时生效。

视频节点高级设置中的随机种子会写入火山请求的 `seed`，并提供服务等级、返回尾帧、任务有效期、优先级和草稿模式输入。

后台配置了 `model_params` 后，画布视频节点的参数面板完全按后台字段、顺序和候选值显示；未配置时才回落到内置默认项。候选值可以直接在后台增删，保存后重新打开视频节点即可生效。

## 首尾帧

- 首帧参考会作为 `content.role=first_frame` 发送。
- 尾帧参考会作为 `content.role=last_frame` 发送。
- 使用首帧或首尾帧时，按火山要求将 `ratio` 自动设置为 `adaptive`。

## Provider 要求

火山方舟 Provider 必须：

- 类型为 `video`。
- 平台为 `doubao`、`volcengine` 或 `ark`。
- 模型已经在该账号的方舟控制台开通。
- 模型标识与 `config_json.model` 一致。

例如 Seedance 2.5：

```json
{
  "model": "doubao-seedance-2-5-260628",
  "model_params": [
    {
      "name": "画面比例",
      "field": "ratio",
      "value": "9:16, 16:9, 1:1, 4:3, 3:4, 21:9, adaptive",
      "asParam": true,
      "showInCanvas": true
    }
  ]
}
```

如果接口返回 `ModelNotOpen`，需要在火山方舟控制台开通对应模型，不是画布参数错误。
