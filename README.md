# DeepSeek Harness 个人事项

在 Harness 中维护一份本地事项台账。通过 [dsh-im](https://github.com/xmanrui/dsh-im) 把个人微信机器人绑定到同一个 Harness 工作区，手机和电脑就能操作同一份台账。定时安排由 Harness 执行，定时任务的最终答复由 dsh-im 投递到微信。

## 在微信里使用

| 发送给微信机器人 | 助理执行的操作 |
| --- | --- |
| 记录周五下午六点前发报价给客户 | 提取事项和截止时间，给出待确认编号 |
| `确认 T-1` | 将 `T-1` 登记为未完成 |
| 列出未完成事项 | 返回已确认、未完成的事项 |
| `完成 T-1` | 保留记录并标为已完成 |
| `取消 T-1` | 保留记录并标为已取消 |
| 每天北京时间 20:00 查询我的未完成事项并把简短摘要发到这个会话 | 使用 Harness 原生定时任务，读取台账并在当前会话输出摘要 |

确认、完成和取消请单独发送一条消息。插件核对 Harness 当前轮真实收到的用户文字和事项编号。定时任务可查询台账。截止时间属于事项字段，若需要按时提醒，请同时让 Harness 创建定时任务。

## 本地安装

本版面向 Harness `0.2.2-rc.5`，需要 Node.js 24 的 SQLite 模块，Harness 桌面端自带运行时。

从源码目录生成安装包：

```powershell
npm test
npm pack
```

在 Harness 桌面端的「插件 → 添加插件」选择生成的 `dsh-personal-tasks-0.1.0.tgz`，启用后重启。Web 也可使用 `dsh plugin --profile web add <安装包绝对路径>`。

在本机创建一个独立的个人事项工作区。默认路径为 `$DSH_HOME/personal-tasks`，未设置 `DSH_HOME` 时为 `~/.dsh/personal-tasks`。若使用其他路径，在所用 profile 的 `cordis.patch.yml` 中加入以下配置并重启。把示例目录换成实际存在的本机目录。

```yaml
- id: personal-tasks
  config:
    workspace: 'E:\Personal Tasks'
```

把该目录添加为 Harness 工作区，并让 dsh-im 的微信机器人与该工作区下的一个 Harness 会话绑定。保持这个工作区专供自己的机器人和桌面会话使用。插件会验证每次调用所处的工作目录。

## 微信和定时投递

1. 安装适配你所用 Harness 版本的 `@xmanrui/dsh-im`，打开 Harness「设置 → IM 机器人 → 微信」，用手机扫码绑定。
2. 在机器人的设置中选择上面的个人事项工作区。手机给机器人发消息后，将机器人绑定到你要保存定时任务的会话。
3. 在 dsh-im 的投递设置中保存自己的机器人私聊为目标，并为它启用会话双向同步或非本聊天发起回合的最终回答投递。只需要收提醒时，保留 Web 用户输入镜像为关闭。投递能力以所安装 dsh-im 版本为准。
4. 使用 Harness 的标准会话模式。在「自动化任务」中确认任务目标是同一个会话，可以先用「立即运行」验证微信能收到摘要。定时运行时保持 Harness Host 在线。

截至 2026-11-28，dsh-im 的 npm 稳定版 `5.10.0` 在 Harness `0.2.2-rc.5` 桌面端有设置入口缺失的报告。[上游 `5.11.0` 固定提交](https://github.com/xmanrui/dsh-im/commit/6d49cfe625a383da76ebc03723e60654539f70f8)包含 `0.2.2-rc.5` 适配。见 [兼容性问题](https://github.com/xmanrui/dsh-im/issues/616)、[上游安装说明](https://github.com/xmanrui/dsh-im#安装)和[定时任务说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/user/guide/schedule.md)。

## 数据保存

台账在工作区的 `.dsh-personal-tasks/tasks.sqlite`，首次使用时创建。停止 Harness 后可复制该数据库备份。代码仓库只包含源码和测试。插件不存微信凭据或聊天原文。Harness、dsh-im 和所选模型仍各自按其配置处理会话消息。
