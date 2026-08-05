# koishi-plugin-friend-like-scheduler

[![GitHub stars](https://img.shields.io/github/stars/lvfengfree/koishi-plugin-friend-like-scheduler?style=flat-square&logo=github)](https://github.com/lvfengfree/koishi-plugin-friend-like-scheduler/stargazers)
[![GitHub license](https://img.shields.io/github/license/lvfengfree/koishi-plugin-friend-like-scheduler?style=flat-square)](https://github.com/lvfengfree/koishi-plugin-friend-like-scheduler/blob/main/LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Koishi](https://img.shields.io/badge/Koishi-Plugin-5c6cff?style=flat-square)](https://koishi.chat/)
[![OneBot](https://img.shields.io/badge/OneBot-v11-2ea44f?style=flat-square)](https://onebot.dev/)
[![NapCat](https://img.shields.io/badge/NapCat-Compatible-ff6b35?style=flat-square)](https://napneko.github.io/)

一个给指定 QQ 好友每天主页点赞的 Koishi + OneBot/NapCat 自动任务插件。

它可以为多个好友生成每日随机任务时间，支持即时执行、次日任务预告、完成通知，并且会尽量避免同一个好友连续两天落在同一时刻。

## 功能亮点

- 为多个好友生成每天不同的随机执行时间
- 随机时间窗口默认支持北京时间 `08:00` 到 `22:00`
- 同一个好友在次日会尽量避开前一天的相同时间
- 每位好友都可以单独配置执行次数
- 每天 `23:00` 自动私聊发送第二天计划
- 支持 `立即点赞` 指令，按顺序逐个执行
- 立即执行时会在两位好友之间随机等待 `30` 到 `60` 秒
- 每日全部完成后，自动私聊发送汇总通知
- 基于 OneBot `send_like` 能力，适配 NapCat / OneBot v11 场景

## 适用场景

- Koishi 部署在 Docker 容器中
- 已经接入 OneBot 适配器
- 机器人账号具备好友主页任务能力
- 你希望把多个好友任务自动化，并且能收到每日计划和完成汇报

## 安装

在 Koishi 项目目录中安装：

```bash
npm install koishi-plugin-friend-like-scheduler
```

如果你使用的是 Docker 版 Koishi，也可以进入容器后执行同样的安装命令。

## 快速配置

在 `koishi.yml` 中添加类似配置：

```yaml
plugins:
  friend-like-scheduler:f1:
    timezone: Asia/Hong_Kong
    windowStart: '08:00'
    windowEnd: '22:00'
    botSelfId: '3900395055'
    notifyUserId: '1077689178'
    notifyBotSelfId: '3900395055'
    targets:
      - name: '1077689178'
        userId: '1077689178'
        likes: 10
        enabled: true
      - name: '1877867677'
        userId: '1877867677'
        likes: 10
        enabled: true
```

## 指令

- `立即点赞`

发送后，插件会立刻按当前任务列表顺序执行，不会一瞬间全部跑完，而是每个好友之间随机间隔 `30` 到 `60` 秒。

## 配置说明

| 字段 | 说明 |
| --- | --- |
| `timezone` | 时区，推荐 `Asia/Hong_Kong` 或 `Asia/Shanghai` |
| `windowStart` | 每日随机时间窗口开始，格式为 `HH:mm` |
| `windowEnd` | 每日随机时间窗口结束，格式为 `HH:mm` |
| `botSelfId` | 默认执行任务的 OneBot 机器人账号 |
| `notifyUserId` | 接收每日计划和完成通知的 QQ 号 |
| `notifyBotSelfId` | 负责发送私聊通知的机器人账号 |
| `targets` | 好友任务列表 |

每条 `targets` 配置包含：

| 字段 | 说明 |
| --- | --- |
| `name` | 展示名称，会出现在每日通知里 |
| `userId` | 目标好友 QQ 号 |
| `likes` | 每次执行次数，插件内部会自动限制在 `1` 到 `10` |
| `botSelfId` | 可选，为该好友单独指定机器人账号 |
| `enabled` | 是否启用该好友任务 |

## 工作流程

1. 插件启动后，为当天或次日生成一份随机任务计划。
2. 每天 `23:00` 自动向 `notifyUserId` 发送次日计划。
3. 到达计划时间后，逐个执行对应好友任务。
4. 全部完成后，再私聊发送当日汇总。
5. 如果手动发送 `立即点赞`，会立即按顺序执行当前未完成任务。

## 注意事项

- 本插件依赖 OneBot 的 `send_like` 能力。
- 不同客户端或协议实现对好友任务的支持程度可能不同，建议优先搭配 NapCat 实测。
- 如果你的 Koishi 使用 Docker 部署，安装插件后通常需要重启容器或重载插件。
- Koishi 官方要求插件以 `koishi-plugin-*` 或 `@scope/koishi-plugin-*` 的包名发布到 npm，才能更好地接入插件生态和市场显示。

参考：

- [Koishi 发布插件文档](https://koishi.chat/en-US/guide/develop/publish.html)
- [Koishi 配置文件文档](https://koishi.chat/en-US/guide/develop/config.html)

## 开发

```bash
npm test
```

## License

[MIT](./LICENSE)
